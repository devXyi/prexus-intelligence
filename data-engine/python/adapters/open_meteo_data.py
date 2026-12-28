"""Keyless point retrieval from Open-Meteo's public CC BY 4.0 data distribution.

See https://registry.opendata.aws/open-meteo/ and https://github.com/open-meteo/open-data
No free hosted forecast API calls, credentials, geocoding or customer identifiers.
"""
from __future__ import annotations

import json
import logging
import math
import threading
import time
from datetime import datetime, timedelta, timezone

import httpx
from omfiles import OmFileReader

from adapters.base import TelemetryRecord
from core.observations import OPEN_DATA, using_open_data

log = logging.getLogger("meteorium.adapter.open_data")
_SLOTS = threading.BoundedSemaphore(2)
STEP = 3 * 3600
SAMPLES = 8

ORIGIN = "https://openmeteo.s3.us-west-2.amazonaws.com"
DOMAIN = "ecmwf_ifs025"
FIELDS = ("temperature_2m", "precipitation", "wind_u_component_10m",
          "wind_v_component_10m", "wind_gusts_10m")
BLOCK = 32768


class DataError(ValueError):
    """An unverified file, coordinate, time axis or data value."""


class StaleRun(DataError):
    """Upstream has no run inside the freshness window."""


def timeout(deadline):
    left = deadline - time.monotonic()
    if left <= 0:
        raise TimeoutError("Forecast time budget exhausted")
    return min(left, 4.0)


class RangeReader:
    """Bounded block access on the fixed Open-Meteo origin, pinned by ETag."""

    def __init__(self, client: httpx.Client, path: str, deadline: float):
        if not path.startswith(("/data/", "/data_run/")) or ".." in path:
            raise DataError("Unsupported object")
        self.client = client
        self.path = path
        self.deadline = deadline
        self.cache = {}
        self.available = 1 << 20
        response = client.head(ORIGIN + self.path, timeout=timeout(self.deadline))
        response.raise_for_status()
        self.length = int(response.headers["Content-Length"])
        self.etag = response.headers["ETag"]
        if self.length < 32 or not self.etag:
            raise DataError("Invalid OM object metadata")

    def size(self, path):
        if path != self.path:
            raise DataError("Unexpected OM object")
        return self.length

    def cat_file(self, path, start, end):
        if path != self.path or not 0 <= start <= end <= self.length or end - start > 1 << 20:
            raise DataError("Invalid OM byte range")
        if start == end:
            return b""
        first = start // BLOCK * BLOCK
        stop = min(self.length, ((end + BLOCK - 1) // BLOCK) * BLOCK)
        for offset, data in self.cache.items():
            if offset <= start and end <= offset + len(data):
                return data[start-offset:end-offset]
        self.available -= stop - first
        if self.available < 0:
            raise DataError("Point exceeds transfer limit")
        headers = {"Range": f"bytes={first}-{stop-1}", "If-Match": self.etag, "Accept-Encoding": "identity"}
        with self.client.stream("GET", ORIGIN + path, headers=headers, timeout=timeout(self.deadline)) as r:
            if (r.status_code != 206 or r.headers.get("Content-Encoding", "identity") != "identity"
                    or r.headers.get("ETag") != self.etag
                    or r.headers.get("Content-Range") != f"bytes {first}-{stop-1}/{self.length}"
                    or int(r.headers.get("Content-Length", -1)) != stop - first):
                raise DataError("Unverified partial object")
            data = r.read()
        if len(data) != stop - first:
            raise DataError("Truncated OM block")
        self.cache[first] = data
        return data[start-first:end-first]


class PublicFile(RangeReader):
    def __init__(self, client: httpx.Client, run: datetime, variable: str, deadline: float):
        if variable not in FIELDS:
            raise DataError("Unsupported field")
        super().__init__(client, f"/data_run/{DOMAIN}/{run:%Y/%m/%d/%H00Z}/{variable}.om", deadline)


def point_series(client, run, variable, y, x, deadline):
    backend = PublicFile(client, run, variable, deadline)
    with OmFileReader.from_fsspec(backend, backend.path) as root:
        if not root.is_array or root.shape[:2] != (721, 1440) or len(root.shape) != 3 or root.shape[2] > 512:
            raise DataError(f"Unexpected IFS dimensions {root.shape}")
        with root.get_child_by_name("time") as times:
            if times.shape != (root.shape[2],):
                raise DataError("Time axis length mismatch")
            stamps = times[:].tolist()
        values = root[y:y+1, x:x+1, :].reshape(-1).tolist()
    return stamps, values, backend.etag


def _metadata(client, path, deadline):
    with client.stream("GET", ORIGIN + path, timeout=timeout(deadline),
                       headers={"Accept-Encoding": "identity"}) as r:
        r.raise_for_status()
        if (r.headers.get("Content-Encoding", "identity") != "identity"
                or not 0 < int(r.headers.get("Content-Length", -1)) <= 256 * 1024):
            raise DataError("Unexpected metadata size")
        return json.loads(r.read())


def _select_run(client, now, deadline):
    meta = _metadata(client, f"/data/{DOMAIN}/static/meta.json", deadline)
    initial = meta["last_run_initialisation_time"]
    if type(initial) is not int or initial % 21600 or initial > now.timestamp():
        raise DataError("Invalid model initialisation")
    # The rolling metadata can update before the complete immutable run is published.
    for delay in (0, 6, 12):
        run = datetime.fromtimestamp(initial, timezone.utc) - timedelta(hours=delay)
        if now - run >= timedelta(hours=18):
            raise StaleRun("No recent forecast")
        path = f"/data_run/{DOMAIN}/{run:%Y/%m/%d/%H00Z}/meta.json"
        try:
            info = _metadata(client, path, deadline)
        except httpx.HTTPStatusError as e:
            if e.response.status_code == 404:
                continue
            raise
        reference = datetime.fromisoformat(info["reference_time"].replace("Z", "+00:00"))
        if reference != run:
            raise DataError("Run reference mismatch")
        return run, info["variables"], ORIGIN + path
    raise DataError("Run metadata unavailable")


def grid_point(lat, lon):
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise DataError("Invalid coordinates")
    return math.floor((lat + 90) * 4 + .5), math.floor((lon + 180) * 4 + .5) % 1440


def _samples(stamps, values, run, start, variable):
    # Use exact UTC endpoints. The first rain/gust interval ends three hours after t0.
    first = int(run.timestamp()) + (STEP if variable in ("precipitation", "wind_gusts_10m") else 0)
    stop = start + SAMPLES * STEP
    count = (stop - first) // STEP + 1
    if (len(stamps) != len(values) or stamps[:count] != list(range(first, stop + 1, STEP))):
        raise DataError("Unexpected forecast cadence")
    window = values[count-SAMPLES:count]
    if len(window) != SAMPLES or not all(type(x) in (int, float) and math.isfinite(x) for x in window):
        raise DataError("Incomplete interval coverage")
    if variable in ("precipitation", "wind_gusts_10m") and min(window) < 0:
        raise DataError("Negative accumulation or gust")
    return window


def _read_point(client, lat, lon, now, deadline):
    y, x = grid_point(lat, lon)
    run, variables, source_url = _select_run(client, now, deadline)
    start = int(now.timestamp()) // STEP * STEP
    window_start = datetime.fromtimestamp(start, timezone.utc)
    data, etags = {}, {}
    for variable in FIELDS:
        if variable not in variables:
            continue
        try:
            stamps, values, etag = point_series(client, run, variable, y, x, deadline)
            data[variable] = _samples(stamps, values, run, start, variable)
            etags[variable] = etag
        except (httpx.HTTPError, ValueError, KeyError, OSError, RuntimeError) as exc:
            log.warning("[weather] %s unavailable (%s)", variable, type(exc).__name__)
    summaries = {}
    if "temperature_2m" in data:
        summaries["temperature_2m_sample_peak_24h"] = max(data["temperature_2m"])
    if "precipitation" in data:
        summaries["precipitation_sum_24h"] = math.fsum(data["precipitation"])
    if "wind_u_component_10m" in data and "wind_v_component_10m" in data:
        pairs = zip(data["wind_u_component_10m"], data["wind_v_component_10m"])
        summaries["wind_speed_ms"] = math.fsum(math.hypot(u, v) for u, v in pairs) / SAMPLES
    if "wind_gusts_10m" in data:
        summaries["wind_gust_max_24h"] = max(data["wind_gusts_10m"])
    metadata = {
        "channel": "open_data", "model": DOMAIN, "model_run": run.isoformat(),
        "window_start": window_start.isoformat(),
        "window_end": (window_start + timedelta(days=1)).isoformat(),
        "grid": {"lat": y / 4 - 90, "lon": x / 4 - 180},
        "interval_hours": 3, "valid_samples": SAMPLES, "expected_samples": SAMPLES,
        "source_url": source_url, "etags": etags,
    }
    # confidence here is the fraction of required samples present, never a skill estimate.
    return [TelemetryRecord(OPEN_DATA.provider, name, lat, lon, round(value, 3),
                            OPEN_DATA.units[name], now, 1.0, (now-run).total_seconds()/3600, metadata)
            for name, value in summaries.items()]


def fetch_point(lat, lon):
    if not using_open_data():
        raise DataError("Public weather ingestion disabled")
    # Bound concurrent readers even if their calling async tasks are cancelled.
    if not _SLOTS.acquire(blocking=False):
        raise DataError("Forecast workers busy")
    try:
        deadline = time.monotonic() + 18
        with httpx.Client(follow_redirects=False, trust_env=False) as client:
            return _read_point(client, lat, lon, datetime.now(timezone.utc), deadline)
    finally:
        _SLOTS.release()


def weather_block(records):
    detail = dict(records[0].metadata)
    coverage = {k: detail.pop(k) for k in ("valid_samples", "expected_samples")}
    missing = sorted(OPEN_DATA.units.keys() - {r.variable for r in records})
    return {
        **detail, "status": "partial" if missing else "live",
        "period": {"start": detail["window_start"][:10], "end": detail["window_end"][:10]},
        "quality_flags": ["missing_" + key for key in missing],
        "attribution": ("This output is based on data and products of the European Centre for "
                        "Medium-Range Weather Forecasts (ECMWF)."),
        "method": "Meteorium aggregated eight 3-hour intervals from the nearest Open-Meteo IFS grid point.",
        "distribution": "https://registry.opendata.aws/open-meteo/",
        "licence": OPEN_DATA.licence,
        "readings": [{"variable": r.variable, "value": r.value, "unit": r.unit, "detail": coverage}
                     for r in records],
    }
