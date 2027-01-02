"""UTC-aligned comparisons for public points. No probability or loss model."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

UTC = timezone.utc
MODELS = ("ecmwf_ifs025", "ncep_gfs013")
STEP = timedelta(hours=6)
UNITS = {"precipitation": "mm", "temperature_2m": "°C"}


class ReviewRequest(BaseModel):
    model_config = ConfigDict(strict=True, allow_inf_nan=False, extra="forbid")
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    metric: Literal["precipitation", "temperature_2m"]
    threshold: float

    @model_validator(mode="after")
    def bounds(self):
        if self.metric == "precipitation" and self.threshold <= 0:
            raise ValueError("Rainfall threshold must be positive")
        if self.metric == "temperature_2m" and self.threshold < -273.15:
            raise ValueError("Invalid temperature")
        return self


def digest(data):
    payload = json.dumps(data, sort_keys=True, allow_nan=False, separators=(",", ":"))
    return hashlib.sha256(payload.encode()).hexdigest()


def stamp(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError("Missing time zone")
    return dt.astimezone(UTC)


def number(x):
    return type(x) in (int, float) and math.isfinite(x)


def offset_km(req, grid):
    lat, lon, dy, dx = (grid[k] for k in ("lat", "lon", "dy", "dx"))
    if not all(map(number, (lat, lon, dy, dx))) or abs(lat) > 90 or abs(lon) > 180:
        raise ValueError("Invalid grid")
    delta = (lon-req.lon+180) % 360 - 180
    if not (0 < dy <= .25 and 0 < dx <= .25 and abs(delta) <= dx/2+1e-6
            and abs(lat-req.lat) <= dy/2+1e-6):
        raise ValueError("Cell outside nearest-grid tolerance")
    a, b = math.radians(req.lat), math.radians(lat)
    hav = math.sin((a-b)/2)**2 + math.cos(a)*math.cos(b)*math.sin(math.radians(delta)/2)**2
    return round(12742 * math.asin(math.sqrt(min(1, max(0, hav)))), 3)


def verify(data, model, req, base, now):
    if not isinstance(data, dict):
        raise ValueError("Missing source")
    if digest({k: v for k, v in data.items() if k != "snapshot_sha256"}) != data["snapshot_sha256"]:
        raise ValueError("Snapshot changed")
    point = data["requested"]
    if (data["dataset"] != model or point["dataset"] != model or data["schema_version"] != "1.0"
            or point["lat"] != req.lat or point["lon"] != req.lon or data["data_class"] != "FORECAST"
            or data["units"][req.metric] != UNITS[req.metric] or data["cadence_hours"] != 6
            or stamp(data["window_start"]) != base or len(data["rows"]) != 4
            or data["quality"] not in ("complete", "partial")):
        raise ValueError("Mismatched forecast series")
    run, expiry, fetched = map(stamp, (data["model_run"], data["expires_at"], data["retrieved_at"]))
    if not run <= base <= fetched <= now < expiry or now-run >= timedelta(hours=18):
        raise ValueError("Invalid issue or retrieval time")
    points = []
    for i, row in enumerate(data["rows"], 1):
        v = row[req.metric]
        if stamp(row["valid_at"]) != base + i * STEP:
            raise ValueError("Misaligned timestamp")
        if v is not None and (not number(v) or v < (0 if req.metric == "precipitation" else -273.15)):
            raise ValueError("Invalid measurement")
        points.append(v)
    info = {k: data[k] for k in ("dataset", "label", "model_run", "retrieved_at", "expires_at",
                                 "snapshot_sha256", "grid", "attribution", "source", "licence", "run_url")}
    info.update(offset_km=offset_km(req, data["grid"]), status="usable")
    return info, points, min(expiry, run+timedelta(hours=18))


def evaluate(req, series, now):
    """Invalidate a bad source independently. Never turn missing evidence into zero."""
    base = now.replace(hour=now.hour//6*6, minute=0, second=0, microsecond=0)
    expiry = min(base+STEP, now+timedelta(minutes=10))
    sources, columns = [], []
    for model in MODELS:
        raw = series.get(model)
        try:
            info, points, until = verify(raw, model, req, base, now)
            expiry = min(expiry, until)
        except (KeyError, TypeError, ValueError, OverflowError, AttributeError):
            status = raw if isinstance(raw, str) and raw in ("busy", "stale", "unavailable") else "rejected"
            info, points = {"dataset": model, "status": status}, [None]*4
        sources.append(info)
        columns.append(points)

    rows = []
    for i, pair in enumerate(zip(*columns), 1):
        end = base+i*STEP
        start = end-STEP if req.metric == "precipitation" else end
        # Never attribute an accumulation already underway to a future period.
        if start < now:
            continue
        seen = [x for x in pair if x is not None]
        crosses = sum(x >= req.threshold for x in seen)
        if not seen:
            status = "missing"
        elif len(seen) == 1:
            status = "single_crossing" if crosses else "incomplete"
        else:
            status = ("below", "disagree", "both_cross")[crosses]
        rows.append({"start": start.isoformat(), "end": end.isoformat(), "values": list(pair),
                     "available": len(seen), "status": status})
    paired = sum(w["available"] == 2 for w in rows)
    if not any(w["available"] for w in rows):
        return None
    first = next((w["start"] for w in rows if w["status"] in
                  {"both_cross", "disagree", "single_crossing"}), None)
    report = {"version": "site-review-v1", "type": "FORECAST_SCREEN", "request": req.model_dump(),
              "unit": UNITS[req.metric], "issued_at": now.isoformat(), "expires_at": expiry.isoformat(),
              "comparison": ">=", "sources": sources, "windows": rows, "paired": paired,
              "first_crossing": first, "coverage": "complete" if paired == len(rows) else "partial"}
    report["report_sha256"] = digest(report)
    return report
