"""Meteorium v1 evidence contract and provider admission at the ingestion boundary."""
from __future__ import annotations

import hashlib
import json
import os
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from typing import Awaitable, Callable


@dataclass(frozen=True)
class Source:
    provider: str
    dataset: str
    data_class: str
    spatial_resolution: str | None
    licence: str
    units: dict[str, str]
    credential: str | None = None
    connected: bool = False

    def admission(self, key: str) -> str | None:
        if not self.connected:
            return "connector_not_implemented"
        if self.credential and not any(os.getenv(k, "").strip() for k in self.credential.split("|")):
            return "missing_credential"
        if key == "open_meteo" and self is not OPEN_DATA and not os.getenv("OPEN_METEO_API_KEY", "").strip():
            if os.getenv("METEORIUM_USAGE") != "noncommercial" or os.getenv("RENDER") or os.getenv("ENV") == "production":
                return "commercial_key_required"
        if key == "era5" and os.getenv("CDS_LICENCE_ACCEPTED") != "1":
            return "licence_not_confirmed"
        return None


OPEN_DATA = Source(
    "Open-Meteo / ECMWF", "ecmwf_ifs025", "FORECAST", "0.25 degrees",
    "https://creativecommons.org/licenses/by/4.0/",
    {"temperature_2m_sample_peak_24h": "degC", "precipitation_sum_24h": "mm",
     "wind_speed_ms": "m/s", "wind_gust_max_24h": "m/s"}, connected=True,
)


def using_open_data() -> bool:
    """A configured customer subscription always takes precedence."""
    return os.getenv("METEORIUM_OPEN_DATA") == "1" and not os.getenv("OPEN_METEO_API_KEY", "").strip()


def source_for(key: str) -> Source:
    if key == "open_meteo" and using_open_data():
        return OPEN_DATA
    if key in ("power", "gfs") and os.getenv("METEORIUM_OPEN_DATA") == "1":
        if key == "power":
            return Source("NASA POWER", "Daily AG / UTC", "MODELLED", "Native grid",
                          OPEN_DATA.licence, {"T2M_MAX": "C", "T2M_MIN": "C", "WS10M": "m/s",
                                              "PRECTOTCORR": "mm/day", "RH2M": "%"}, connected=True)
        return Source("NOAA via Open-Meteo", "ncep_gfs013", "FORECAST", "0.117 degrees",
                      OPEN_DATA.licence, {"temperature_2m": "degC", "precipitation": "mm"}, connected=True)
    return SOURCES[key]


SOURCES = {
    "firms": Source("NASA FIRMS", "VIIRS_SNPP_NRT,VIIRS_NOAA20_NRT,MODIS_NRT",
                    "OBSERVED", "VIIRS 375 m / MODIS 1 km",
                    "https://firms.modaps.eosdis.nasa.gov/api/area/",
                    {"frp": "MW", "count": "detections", "distance_km": "km"},
                    "NASA_FIRMS_KEY|FIRMS_API_KEY", True),
    "open_meteo": Source("Open-Meteo", "ecmwf_ifs025", "FORECAST", "0.25 degrees",
                         "https://open-meteo.com/en/terms",
                         {"temperature_2m_max": "degC", "precipitation_sum": "mm",
                          "wind_speed_ms": "m/s", "extreme_wind_prob_7d": "fraction of valid hours", "heat_stress_prob_7d": "fraction of valid hours"},
                         connected=True),
    "era5": Source("Copernicus CDS", "reanalysis-era5-single-levels-timeseries",
                   "MODELLED", "0.25 degrees", "https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels-timeseries?tab=download",
                   {"temp_mean_c": "degC", "temp_max_c": "degC", "precip_total_mm": "mm",
                    "wind_max_ms": "m/s"}, "CDS_KEY", True),
    # Inventory only. A name, a public URL or a credential cannot enable a connector.
    "power": Source("NASA POWER", "daily point", "MODELLED", None,
                    "https://power.larc.nasa.gov/docs/", {}),
    "gfs": Source("NOAA", "GFS", "FORECAST", None, "https://registry.opendata.aws/noaa-gfs-bdp-pds/", {}),
    "ecmwf": Source("ECMWF", "Open Data", "FORECAST", None,
                    "https://www.ecmwf.int/en/forecasts/datasets/open-data", {}),
    "carbon_monitor": Source("Carbon Monitor", "daily emissions", "MODELLED", None,
                             "https://carbonmonitor.org/", {}),
}


def catalog():
    result = []
    for name in SOURCES:
        spec = source_for(name)
        result.append({"id": name, "provider": spec.provider, "dataset": spec.dataset,
                       "connected": spec.connected, "blocked_reason": spec.admission(name),
                       "licence": spec.licence})
    return result


async def ingest(key: str, fetch: Callable[[float, float], Awaitable[dict]],
                 lat: float, lon: float) -> dict:
    """Authenticate separately. No provider calls or cached answers when admission fails."""
    reason = source_for(key).admission(key)
    if reason:
        return {"status": "not_configured", "reason": reason, "error": {
            "missing_credential": "Provider credential missing.",
            "licence_not_confirmed": "Dataset licence acceptance is unconfirmed.",
            "commercial_key_required": "Customer forecast key required on this deployment.",
            "connector_not_implemented": "Connector unavailable.",
        }[reason]}
    return await fetch(lat, lon)


def _parse(value):
    if not isinstance(value, str):
        return None
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return stamp if stamp.tzinfo else None
    except ValueError:
        return None


def envelope(lat: float, lon: float, fires: dict, weather: dict, era5: dict, now=None):
    """Hashes cover normalized, location-bound source blocks, never upstream credentials."""
    now = now or datetime.now(timezone.utc)
    evidence = []
    result = {}
    warnings = []
    for name, key, raw in (("firms", "firms", fires), ("weather", "open_meteo", weather),
                           ("era5", "era5", era5)):
        spec = source_for(key)
        block = dict(raw)
        retrieval = block.get("retrieved_at") or block.get("fetched_at")
        timestamp = _parse(retrieval)
        expires = timestamp + timedelta(seconds=43200 if name == "era5" else 600) if timestamp else None
        if name == "weather" and block.get("channel") == "open_data":
            run = _parse(block.get("model_run"))
            if not run or run > now or not expires:
                block = {"status": "error", "error": "Unverified forecast run."}
            else:
                expires = min(expires, run + timedelta(hours=18))
        if block.get("status") in ("live", "partial"):
            if not timestamp or timestamp > now + timedelta(minutes=1):
                block = {"status": "error", "error": "Unverified retrieval time."}
            elif expires <= now:
                block = {"status": "stale", "error": "Source retrieval has expired."}
        if block.get("status") in ("live", "partial") and name == "era5":
            start = block.get("period", {}).get("start")
            end = block.get("period", {}).get("end")
            latest = block.get("latest_date")
            if not start or not end or not latest or not start <= latest <= end:
                block = {"status": "stale", "error": "Reanalysis outside the requested period."}
            elif latest < end or any(block.get(k) is None for k in spec.units):
                block.update(status="partial", quality_flags=["incomplete_reanalysis"])
        if block.get("status") in ("live", "partial") and name == "firms" and block.get("count"):
            latest = _parse(block.get("latest_acquired"))
            if not latest or latest > now + timedelta(minutes=15) or latest < now - timedelta(days=2):
                block = {"status": "stale", "error": "No acquisition time within the search window."}
        status = block.get("status", "error")
        usable = status in ("live", "partial")
        if not usable or status == "partial":
            warnings.append(name + " " + block.get("reason", status))
        if name == "firms" and status == "partial" and not block.get("count"):
            block["count"] = None
        if name == "firms" and not block.get("count"):
            block["max_frp_mw"] = None
        period = block.get("period") or {}
        normalized = {"lat": lat, "lon": lon, "source_id": key, "block": block}
        digest = hashlib.sha256(json.dumps(normalized, sort_keys=True, separators=(",", ":"),
                                           allow_nan=False).encode()).hexdigest() if usable else None
        meta = asdict(spec)
        del meta["credential"], meta["connected"]
        if not usable:
            meta["data_class"] = "STALE" if status == "stale" else "UNAVAILABLE"
        evidence.append({
            **meta, "source_id": key, "field": name, "dataset_version": block.get("model_run"),
            "observed_at": block.get("latest_acquired"), "valid_from": period.get("start"),
            "valid_to": period.get("end"), "retrieved_at": retrieval,
            "expires_at": expires.isoformat() if expires else None,
            "quality": status, "quality_flags": block.get("quality_flags", []),
            "normalized_sha256": digest,
        })
        result[name] = block
    usable_count = sum(e["quality"] in ("live", "partial") for e in evidence)
    status = "complete" if not warnings else "partial" if usable_count else "unavailable"
    return {"schema_version": "1.0", "generated_at": now.isoformat(), "lat": lat, "lon": lon,
            "status": status, "calibrated": False, "evidence": evidence, "warnings": warnings, **result}
