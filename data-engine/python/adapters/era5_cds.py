"""
adapters/era5_cds.py
ERA5 point time series from the Copernicus Climate Data Store (CDS).

Uses the CDS "retrieve" REST API (submit job -> poll -> download zipped CSV)
with dataset reanalysis-era5-single-levels-timeseries. ERA5 runs about five days
behind real time, so this is recent climate context, not a live feed. Jobs are
queued on the CDS side, so retrieval runs in a background task and callers read
its status.

Env: CDS_KEY  personal access token from the CDS profile page (required)
     CDS_URL  default https://cds.climate.copernicus.eu/api
The dataset licence must also be accepted once on its CDS download page.
"""

from __future__ import annotations

import asyncio
import csv
import io
import logging
import math
import os
import time
import zipfile
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urljoin

import httpx

logger = logging.getLogger("meteorium.adapter.era5_cds")

DATASET = "reanalysis-era5-single-levels-timeseries"
LICENCE_URL = f"https://cds.climate.copernicus.eu/datasets/{DATASET}?tab=download"

_VARIABLES = [
    "2m_temperature",
    "total_precipitation",
    "10m_u_component_of_wind",
    "10m_v_component_of_wind",
]
# CSV columns use ECMWF short names; accept the long names too.
_COLUMNS = {
    "t2m": ("t2m", "2m_temperature"),
    "tp":  ("tp", "total_precipitation"),
    "u10": ("u10", "10m_u_component_of_wind"),
    "v10": ("v10", "10m_v_component_of_wind"),
}
_LAG_DAYS    = 6
_WINDOW_DAYS = 30
_JOB_TIMEOUT = 600.0
_CACHE_TTL   = 12 * 3600
_ERROR_TTL   = 300
_MAX_ENTRIES = 256
_MAX_PENDING = 20
_MAX_DOWNLOAD = 4 * 1024 * 1024
_MAX_UNPACKED = 12 * 1024 * 1024


class CDSError(RuntimeError):
    pass


def _base_url() -> str:
    url = (os.environ.get("CDS_URL") or "https://cds.climate.copernicus.eu/api").strip().rstrip("/")
    if url.endswith("/api/v2"):
        url = url[:-3]
    if url != "https://cds.climate.copernicus.eu/api":
        raise CDSError("Use the Copernicus HTTPS API endpoint for CDS_URL")
    return url


def _token() -> str:
    return (os.environ.get("CDS_KEY") or os.environ.get("CDSAPI_KEY") or "").strip()


def grid_cell(lat: float, lon: float) -> tuple[float, float]:
    """ERA5 sits on a 0.25 degree grid."""
    return round(lat * 4) / 4, round(lon * 4) / 4


def _detail(resp: httpx.Response) -> str:
    try:
        body = resp.json()
        parts = [str(body.get(k, "")) for k in ("title", "detail", "message", "traceback")]
        text = " - ".join(p for p in parts if p)
    except (ValueError, AttributeError):
        text = resp.text
    return text.strip()[:200]


def _check(resp: httpx.Response, step: str) -> None:
    if resp.is_success:
        return
    detail = _detail(resp)
    if "licen" in detail.lower():
        raise CDSError(f"CDS licence not accepted. Accept it at {LICENCE_URL}")
    if resp.status_code == 401:
        raise CDSError("CDS rejected the token in CDS_KEY")
    raise CDSError(f"CDS {step} failed (HTTP {resp.status_code})")


async def retrieve_point(
    client: httpx.AsyncClient,
    lat: float,
    lon: float,
    start: date,
    end: date,
    *,
    token: str,
    base: str,
    first_delay: float = 1.0,
) -> bytes:
    headers = {"PRIVATE-TOKEN": token}
    root = f"{base}/retrieve/v1"
    inputs = {
        "variable": _VARIABLES,
        "location": {"latitude": lat, "longitude": lon},
        "date": [f"{start.isoformat()}/{end.isoformat()}"],
        "data_format": "csv",
    }
    resp = await client.post(f"{root}/processes/{DATASET}/execution",
                             json={"inputs": inputs}, headers=headers)
    _check(resp, "submit")
    job_id = resp.json()["jobID"]
    if not isinstance(job_id, str) or not job_id.replace("-", "").isalnum():
        raise CDSError("Invalid CDS job identifier")

    deadline, delay = time.monotonic() + _JOB_TIMEOUT, first_delay
    while True:
        resp = await client.get(f"{root}/jobs/{job_id}", headers=headers)
        _check(resp, "status")
        status = resp.json().get("status")
        if status == "successful":
            break
        if status in ("failed", "rejected", "dismissed", "deleted"):
            why = await client.get(f"{root}/jobs/{job_id}/results", headers=headers)
            _check(why, "job")
            raise CDSError(f"CDS job {status}")
        if time.monotonic() > deadline:
            raise CDSError("CDS job was still queued after 10 minutes")
        await asyncio.sleep(delay)
        delay = min(delay * 1.5, 10.0)

    resp = await client.get(f"{root}/jobs/{job_id}/results", headers=headers)
    _check(resp, "results")
    href = resp.json()["asset"]["value"]["href"]
    # The download lives on object storage: do not forward the token to it.
    target = urljoin(str(resp.url), href)
    if not target.startswith("https://"):
        raise CDSError("CDS returned an invalid download address")
    async with client.stream("GET", target, follow_redirects=False) as download:
        if not download.is_success:
            raise CDSError(f"CDS download failed (HTTP {download.status_code})")
        data = bytearray()
        async for chunk in download.aiter_bytes():
            data.extend(chunk)
            if len(data) > _MAX_DOWNLOAD:
                raise CDSError("CDS download exceeds the point series limit")
        return bytes(data)


def parse_payload(content: bytes) -> list[dict]:
    """Zip of CSVs (or a bare CSV) -> one dict per timestamp, oldest first."""
    if content[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            if sum(entry.file_size for entry in archive.infolist()) > _MAX_UNPACKED:
                raise CDSError("CDS archive exceeds the point series limit")
            texts = [archive.read(n).decode("utf-8-sig")
                     for n in archive.namelist() if n.lower().endswith(".csv")]
    else:
        texts = [content.decode("utf-8-sig")]

    rows: dict[str, dict] = {}
    for text in texts:
        for row in csv.DictReader(io.StringIO(text)):
            stamp = row.get("valid_time") or row.get("time") or row.get("datetime")
            if not stamp:
                continue
            out = rows.setdefault(stamp, {"time": stamp})
            for short, names in _COLUMNS.items():
                for name in names:
                    raw = row.get(name)
                    if raw in (None, ""):
                        continue
                    try:
                        value = float(raw)
                    except ValueError:
                        continue
                    if math.isfinite(value):
                        out[short] = value
                    break
    if not rows:
        raise CDSError("CDS returned a file with no rows")
    return [rows[k] for k in sorted(rows)]


def summarise(rows: list[dict]) -> dict:
    days: dict[str, dict] = {}
    for r in rows:
        day = days.setdefault(r["time"][:10], {"t": [], "p": [], "w": []})
        if "t2m" in r:
            day["t"].append(r["t2m"] - 273.15)
        if "tp" in r:
            day["p"].append(max(r["tp"], 0.0) * 1000.0)        # metres -> mm
        if "u10" in r and "v10" in r:
            day["w"].append(math.hypot(r["u10"], r["v10"]))

    temps = [t for d in days.values() for t in d["t"]]
    if not temps:
        raise CDSError("CDS file had no 2 m temperature column")
    rain  = [p for d in days.values() for p in d["p"]]
    winds = [w for d in days.values() for w in d["w"]]

    return {
        "latest_date":     max(days),
        "hours":           len(rows),
        "temp_mean_c":     round(sum(temps) / len(temps), 1),
        "temp_max_c":      round(max(temps), 1),
        "precip_total_mm": round(sum(rain), 1) if rain else None,
        "wind_max_ms":     round(max(winds), 1) if winds else None,
        "daily": [
            {"date": name,
             "temp_mean_c": round(sum(d["t"]) / len(d["t"]), 1) if d["t"] else None,
             "precip_mm":   round(sum(d["p"]), 1) if d["p"] else None}
            for name, d in sorted(days.items())
        ],
    }


class ERA5Service:
    """Cache plus background retrieval, one job per ERA5 grid cell."""

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None):
        self._cache:  dict = {}    # cell -> (data, expires)
        self._errors: dict = {}    # cell -> (message, expires)
        self._tasks:  dict = {}    # cell -> Task
        self._slots = asyncio.Semaphore(2)
        self._transport = transport

    def status(self, lat: float, lon: float) -> dict:
        """Current state for this cell; starts a retrieval when one is needed."""
        token = _token()
        if not token:
            return {"status": "not_configured", "error": "CDS_KEY is not set on the data engine"}
        if ":" in token:
            return {"status": "error",
                    "error": "CDS_KEY is in the retired UID:KEY format. Use the token from your CDS profile."}

        cell, now = grid_cell(lat, lon), time.monotonic()
        hit = self._cache.get(cell)
        if hit and hit[1] > now:
            return {"status": "live", **hit[0]}
        failed = self._errors.get(cell)
        if failed and failed[1] > now:
            return {"status": "error", "error": failed[0]}

        if cell not in self._tasks:
            if len(self._tasks) >= _MAX_PENDING:
                return {"status": "error", "error": "Too many CDS requests queued. Try again shortly."}
            self._tasks[cell] = asyncio.get_running_loop().create_task(self._run(cell, token))
        return {"status": "pending"}

    async def close(self) -> None:
        tasks = list(self._tasks.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._tasks.clear()

    async def wait(self, lat: float, lon: float, seconds: float) -> None:
        task = self._tasks.get(grid_cell(lat, lon))
        if task:
            await asyncio.wait({task}, timeout=seconds)   # does not cancel on timeout

    @staticmethod
    def _put(store: dict, key, value) -> None:
        if len(store) >= _MAX_ENTRIES:
            store.pop(next(iter(store)))
        store[key] = value

    async def _run(self, cell: tuple[float, float], token: str) -> None:
        lat, lon = cell
        end = datetime.now(timezone.utc).date() - timedelta(days=_LAG_DAYS)
        start = end - timedelta(days=_WINDOW_DAYS - 1)
        try:
            async with self._slots:
                async with httpx.AsyncClient(timeout=60, transport=self._transport) as client:
                    content = await retrieve_point(client, lat, lon, start, end,
                                                   token=token, base=_base_url())
            data = summarise(parse_payload(content))
            data.update(
                grid={"lat": lat, "lon": lon},
                period={"start": start.isoformat(), "end": end.isoformat()},
                dataset=DATASET,
                retrieved_at=datetime.now(timezone.utc).isoformat(),
            )
            self._put(self._cache, cell, (data, time.monotonic() + _CACHE_TTL))
            self._errors.pop(cell, None)
        except Exception as e:
            message = str(e) if isinstance(e, CDSError) else "CDS retrieval failed. Retry later."
            logger.warning("[ERA5] retrieval failed (%s)", type(e).__name__)
            self._put(self._errors, cell, (message, time.monotonic() + _ERROR_TTL))
        finally:
            self._tasks.pop(cell, None)
