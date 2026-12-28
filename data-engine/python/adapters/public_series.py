"""Allowlisted public data products for Meteorium. No user-supplied network paths."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import math
import os
import time

import httpx
from pydantic import BaseModel, ConfigDict, Field, model_validator

from adapters.open_meteo_data import DataError, StaleRun, RangeReader, OmFileReader, ORIGIN, _metadata, timeout
from predictive.empirical import digest

UTC = timezone.utc
LICENCE = "https://creativecommons.org/licenses/by/4.0/"
AWS = "https://registry.opendata.aws/open-meteo/"
POWER = "https://power.larc.nasa.gov/api/temporal/daily/point"
ECMWF = "This output is based on data and products of the European Centre for Medium-Range Weather Forecasts (ECMWF)."
C3S = "Contains modified Copernicus Climate Change Service information. Neither the European Commission nor ECMWF is responsible for its use."
CAMS = "Contains modified Copernicus Atmosphere Monitoring Service information. Neither the European Commission nor ECMWF is responsible for its use."
NASA = "NASA Langley Research Center POWER Project, NASA Earth Science Division. Daily UTC data selected by Meteorium."
# Domain grids follow Open-Meteo's published model definitions. Validate dimensions
# and time axes on each read. Do not infer latitude direction from shape alone.
QUARTER = (721, 1440, -90., .25)
VARIABLES = {"temperature_2m": "°C", "precipitation": "mm", "wave_height": "m", "pm2_5": "µg/m³"}
MET = ("temperature_2m", "precipitation")
# Key, provider, dimensions and positive latitude step, native cadence in hours, variables.
FORECASTS = {
    "ecmwf_ifs025": ("ECMWF IFS", QUARTER, 3, MET),
    "ecmwf_aifs025_single": ("ECMWF AIFS", QUARTER, 6, MET),
    "ncep_gfs013": ("NOAA GFS", (1536, 3072, -.11714935*1535/2, .11714935), 1, MET),
    "meteofrance_arpege_world025": ("Météo-France ARPEGE", QUARTER, 1, MET),
    "jma_gsm": ("Japan Meteorological Agency GSM", (361, 720, -90., .5), 6, MET),
    "cma_grapes_global": ("China Meteorological Administration GRAPES", (1440, 2880, -89.9375, .125), 3, MET),
    "ukmo_global_deterministic_10km": ("UK Met Office Global", (1920, 2560, -90., 180/1920), 1, MET),
    "cams_global": ("Copernicus CAMS global air quality", (451, 900, -90., .4), 1, ("pm2_5",)),
    "ecmwf_wam025": ("ECMWF WAM ocean waves", QUARTER, 3, ("wave_height",)),
    "ncep_gfswave025": ("NOAA GFS Wave", QUARTER, 1, ("wave_height",)),
}
ARCHIVES = {
    "copernicus_era5": ("Copernicus ERA5", QUARTER, 1940),
    "copernicus_era5_land": ("Copernicus ERA5-Land", (1801, 3600, -90., .1), 1950),
}
POWER_UNITS = {"T2M_MAX": "C", "T2M_MIN": "C", "PRECTOTCORR": "mm/day", "WS10M": "m/s", "RH2M": "%"}
HISTORY = {"power": "NASA POWER", **{k: v[0] for k, v in ARCHIVES.items()}}


def enabled():
    return os.getenv("METEORIUM_OPEN_DATA") == "1"


def catalogue():
    sources = []
    for key, label in {**HISTORY, **{k: v[0] for k, v in FORECASTS.items()}}.items():
        sources.append({"id": key, "label": label, "type": "history" if key in HISTORY else "forecast",
                        "licence": LICENCE, "source": "https://power.larc.nasa.gov/" if key == "power" else AWS,
                        "enabled": enabled()})
    return {"version": 1, "sources": sources}


class SeriesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    dataset: str
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    start: date | None = None
    end: date | None = None

    @model_validator(mode="after")
    def validate_range(self):
        if self.dataset in HISTORY:
            if not self.start or not self.end or not 0 <= (self.end-self.start).days < 366:
                raise ValueError("Select 1 to 366 UTC days.")
            minimum = ARCHIVES[self.dataset][2] if self.dataset in ARCHIVES else 1981
            if self.start.year < minimum or self.end >= datetime.now(UTC).date():
                raise ValueError("Dates outside the historical period.")
        elif self.dataset not in FORECASTS or self.start or self.end:
            raise ValueError("Select an available model and date range.")
        return self


def _number(value, kind, fill=None):
    if type(value) not in (float, int) or not math.isfinite(value) or value == fill:
        return None
    if kind in ("temperature_2m", "T2M_MAX", "T2M_MIN"):
        if value < -273.15:
            return None
    elif value < 0 or (kind == "RH2M" and value > 100):
        return None
    return round(value, 5)


def _days(req):
    for i in range((req.end - req.start).days + 1):
        yield req.start + timedelta(days=i)


def _power(c, req, deadline):
    params = {"latitude": req.lat, "longitude": req.lon, "parameters": ",".join(POWER_UNITS),
              "community": "AG", "format": "JSON", "time-standard": "UTC",
              "start": req.start.strftime("%Y%m%d"), "end": req.end.strftime("%Y%m%d")}
    with c.stream("GET", POWER, params=params, timeout=min(12., deadline-time.monotonic())) as r:
        r.raise_for_status()
        payload = bytearray()
        for chunk in r.iter_bytes(65536):
            if len(payload)+len(chunk) > 1024*1024 or time.monotonic() >= deadline:
                raise DataError("Excessive NASA response")
            payload.extend(chunk)
    data = json.loads(payload)
    h = data["header"]
    if (h["time_standard"] != "UTC" or h["start"] != params["start"] or h["end"] != params["end"]
            or any(data["parameters"][k]["units"] != u for k,u in POWER_UNITS.items())):
        raise DataError("Invalid NASA metadata")
    values = data["properties"]["parameter"]
    rows = []
    for day in _days(req):
        row = {k: _number(values[k].get(day.strftime("%Y%m%d")), k, h["fill_value"]) for k in POWER_UNITS}
        if row["T2M_MIN"] is not None and row["T2M_MAX"] is not None and row["T2M_MIN"] > row["T2M_MAX"]:
            row["T2M_MIN"] = row["T2M_MAX"] = None
        rows.append({"date": day.isoformat(), **row})
    return {"label": HISTORY["power"], "rows": rows, "units": POWER_UNITS, "cadence_hours": 24,
            "source": POWER, "attribution": NASA, "product_version": h["api"]["version"],
            "spatial_resolution": "Native POWER meteorological grid, no site correction",
            "raw_sha256": hashlib.sha256(payload).hexdigest(),
            "method": "Daily UTC series. Missing values and invalid physical values are null."}


def _grid(req, definition):
    ny, nx, south, dy = definition
    row = max(0, min(ny-1, math.floor((req.lat-south)/dy+.5)))
    col = math.floor((req.lon+180)*nx/360+.5) % nx
    return row, col, {"lat": round(south+row*dy, 6), "lon": round(-180+col*360/nx, 6),
                      "dy": round(dy, 8), "dx": round(360/nx, 8)}


def _archive(c, req, deadline):
    key = req.dataset
    label, definition, _ = ARCHIVES[key]
    y,x,grid = _grid(req, definition)
    meta = _metadata(c, f"/data/{key}/static/meta.json", deadline)
    size = meta["chunk_time_length"]
    if size != 504 or meta["temporal_resolution_seconds"] != 3600:
        raise DataError("Unknown archive layout")
    # Rolling hourly files are indexed by hours since the Unix epoch.
    first = (req.start-date(1970,1,1)).days*24
    stop = (req.end-date(1970,1,1)).days*24 + 24
    if stop*3600 > meta["data_end_time"]:
        raise DataError("Requested data not yet published")
    stamps = {}
    etags = {}
    for i in range(first//size, (stop-1)//size+1):
        path = f"/data/{key}/temperature_2m/chunk_{i}.om"
        data = RangeReader(c, path, deadline)
        with OmFileReader.from_fsspec(data, path) as root:
            if not root.is_array or root.shape != (*definition[:2], size):
                raise DataError("Unexpected archive grid")
            samples = root[y:y+1, x:x+1, :].reshape(-1).tolist()
        etags[path] = data.etag
        stamps.update((i*size+t, _number(value, "temperature_2m")) for t, value in enumerate(samples))
    rows = []
    for i, day in enumerate(_days(req)):
        hours = [stamps[first+24*i+h] for h in range(24)]
        valid = None not in hours
        rows.append({"date": day.isoformat(), "T2M_MAX": max(hours) if valid else None,
                     "T2M_MIN": min(hours) if valid else None,
                     "T2M_MEAN": round(math.fsum(hours)/24, 4) if valid else None})
    return {"label": label, "rows": rows, "grid": grid, "source": AWS, "etags": etags,
            "units": {"T2M_MAX":"°C", "T2M_MIN":"°C", "T2M_MEAN":"°C"}, "cadence_hours":24,
            "attribution": f"Open-Meteo / {label}. {C3S} {ECMWF}",
            "method": "Nearest grid cell. Maximum, minimum and mean of all 24 hourly 2 m samples per UTC day."}


def _forecast(c, req, now, deadline):
    key = req.dataset
    label, definition, step, variables = FORECASTS[key]
    y,x,grid = _grid(req, definition)
    meta = _metadata(c, f"/data/{key}/static/meta.json", deadline)
    initial = meta["last_run_initialisation_time"]
    if type(initial) is not int or initial % 3600 or initial > now.timestamp():
        raise DataError("Invalid run time")
    run = datetime.fromtimestamp(initial, UTC)
    age = 24 if key == "cams_global" else 18
    if now-run >= timedelta(hours=age):
        raise StaleRun("Forecast run expired")
    base = f"/data_run/{key}/{run:%Y/%m/%d/%H00Z}"
    info = _metadata(c, base+"/meta.json", deadline)
    if datetime.fromisoformat(info["reference_time"].replace("Z", "+00:00")) != run:
        raise DataError("Run mismatch")
    # Common time base across models. Do not combine model steps as ensemble members.
    start = int(now.timestamp()) // 21600 * 21600
    endpoints = list(range(start + 21600, start+86401, 21600))
    rows = [{"valid_at": datetime.fromtimestamp(t, UTC).isoformat()} for t in endpoints]
    etags = {}
    for variable in variables:
        if variable not in info["variables"]:
            raise DataError("Missing model field")
        path = f"{base}/{variable}.om"
        data = RangeReader(c,path,deadline)
        with OmFileReader.from_fsspec(data,path) as root:
            if not root.is_array or root.shape[:2] != definition[:2] or len(root.shape)!=3 or root.shape[2]>512:
                raise DataError("Unknown grid")
            with root.get_child_by_name("time") as axis:
                if axis.shape != (root.shape[2],):
                    raise DataError("Invalid time axis")
                times = axis[:].tolist()
            values = root[y:y+1,x:x+1,:].reshape(-1).tolist()
        if times != sorted(set(times)) or times[0] < initial:
            raise DataError("Invalid forecast times")
        by_time = {t: _number(v,variable) for t,v in zip(times,values)}
        for row, t in zip(rows,endpoints):
            if variable == "precipitation":
                interval = list(range(t-21600+step*3600,t+1,step*3600))
                # Even a missing internal step invalidates the whole accumulation.
                subset = [by_time.get(q) for q in interval]
                row[variable] = round(math.fsum(subset), 4) if None not in subset else None
            else:
                row[variable] = by_time.get(t)
        etags[path] = data.etag
    credit = f"Open-Meteo / {label}."
    if key.startswith("ecmwf"):
        credit += " " + ECMWF
    if key == "cams_global":
        credit += " " + CAMS
    return {"label": label, "source": AWS, "attribution": credit, "grid": grid, "etags": etags,
            "model_run": run.isoformat(), "run_url": ORIGIN + base + "/meta.json", "rows": rows,
            "units": {k: VARIABLES[k] for k in variables}, "cadence_hours":6,
            "window_start":datetime.fromtimestamp(start, UTC).isoformat(),
            "expires_at":min(run+timedelta(hours=age),now+timedelta(minutes=10)).isoformat(),
            "method":"Nearest grid cell. Six-hour samples. Precipitation is summed over each preceding six-hour interval."}


def fetch_series(req, now=None):
    if not enabled():
        raise PermissionError("Public data disabled")
    now = now or datetime.now(UTC)
    deadline = time.monotonic()+23
    with httpx.Client(follow_redirects=False, trust_env=False, headers={"User-Agent":"Meteorium/1.0 (+https://prexus.in)"}) as c:
        if req.dataset == "power":
            out = _power(c,req,deadline)
        elif req.dataset in ARCHIVES:
            out = _archive(c,req,deadline)
        else:
            out = _forecast(c,req,now,deadline)
    missing = sum(v is None for row in out["rows"] for k,v in row.items() if k in out["units"])
    if missing == len(out["rows"])*len(out["units"]):
        raise DataError("No valid measurements")
    out.update(schema_version="1.0", quality="partial" if missing else "complete",
               missing_values=missing, dataset=req.dataset, licence=LICENCE,
               requested=req.model_dump(mode="json"), retrieved_at=datetime.now(UTC).isoformat(),
               data_class="REANALYSIS" if req.dataset in HISTORY else "FORECAST")
    out["snapshot_sha256"] = digest(out)
    return out
