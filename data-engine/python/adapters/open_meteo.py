"""Open-Meteo ECMWF IFS summaries. Hour fractions are descriptive, not probabilities."""
from __future__ import annotations

import asyncio
import logging
import os
import math
import time
from datetime import datetime, timezone, timedelta
from typing import Optional

import aiohttp

from adapters.base import BaseAdapter, TelemetryRecord
from core.observations import SOURCES, using_open_data

logger = logging.getLogger("meteorium.adapter.open_meteo")

# ── API endpoints ─────────────────────────────────────────────────────────────

_BASE_URL = "https://api.open-meteo.com/v1/forecast"


class ForecastFailure(RuntimeError):
    """Only locally constructed status messages. Never include URLs or response bodies."""



_HOURLY_VARS = ["temperature_2m", "wind_speed_10m", "wind_gusts_10m"]
_DAILY_VARS = ["temperature_2m_max", "precipitation_sum"]


class OpenMeteoAdapter(BaseAdapter):

    SOURCE_NAME            = "Open-Meteo / ECMWF"
    REFRESH_INTERVAL_HOURS = 3.0
    TIMEOUT_SECONDS        = 15
    MAX_RETRIES            = 3

    # Client-side rate limit: max 8 concurrent requests
    _semaphore = asyncio.Semaphore(8)

    def __init__(self, *args, **kwargs):
        super().__init__()
        self._retry_at = 0.0

    async def fetch(
        self,
        lat: float,
        lon: float,
        **kwargs,
    ) -> list[TelemetryRecord]:
        t0 = time.monotonic()
        try:
            if using_open_data():
                from adapters.open_meteo_data import fetch_point, StaleRun
                try:
                    records = await asyncio.to_thread(fetch_point, lat, lon)
                except StaleRun as exc:
                    raise ForecastFailure("Forecast run expired") from exc
            else:
                raw = await self._fetch_raw(lat, lon)
                records = self._parse(lat, lon, raw)
            if not records:
                raise ValueError("No usable forecast values")
            self._mark_success((time.monotonic() - t0) * 1000)
            logger.info("[weather] Open-Meteo %s, %d summaries in %.2fs",
                        records[0].metadata.get("channel", "hosted"), len(records), time.monotonic() - t0)
            return records
        except ForecastFailure as e:
            self._mark_failure(str(e))
            return []
        except Exception as e:
            logger.warning("[weather] Forecast unavailable (%s)", type(e).__name__)
            self._mark_failure("Forecast unavailable (" + type(e).__name__ + ")")
            return []

    async def _fetch_raw(self, lat: float, lon: float, **kwargs) -> dict:
        if time.monotonic() < self._retry_at:
            raise ForecastFailure("Forecast HTTP 429")
        if SOURCES["open_meteo"].admission("open_meteo"):
            raise ForecastFailure("Forecast licence not configured")
        key = os.getenv("OPEN_METEO_API_KEY", "").strip()
        url = "https://customer-api.open-meteo.com/v1/forecast" if key else _BASE_URL
        params = {
            **({"apikey": key} if key else {}),
            "latitude":       round(lat, 4),
            "longitude":      round(lon, 4),
            "hourly":         ",".join(_HOURLY_VARS),
            "daily":          ",".join(_DAILY_VARS),
            "forecast_days":  7,
            "models":         "ecmwf_ifs025",
            "timezone":       "UTC",
            "wind_speed_unit":"ms",
        }
        reason = "Forecast unavailable"
        for attempt in range(1, self.MAX_RETRIES + 1):
            try:
                async with self._semaphore:
                    timeout = aiohttp.ClientTimeout(total=self.TIMEOUT_SECONDS)
                    async with aiohttp.ClientSession(timeout=timeout, headers={
                        "User-Agent": "Meteorium/2.1 (+https://prexus.in)"
                    }) as session:
                        async with session.get(url, params=params, allow_redirects=False) as resp:
                            if resp.status == 429:
                                self._retry_at = time.monotonic() + 60
                            if resp.status == 200:
                                payload = await resp.json()
                                if not isinstance(payload, dict) or payload.get("error"):
                                    raise ForecastFailure("Invalid forecast response")
                                return payload
                            reason = f"Forecast HTTP {resp.status}"
                            if resp.status < 500:
                                raise ForecastFailure(reason)
            except ForecastFailure:
                raise
            except (aiohttp.ClientError, asyncio.TimeoutError, ValueError) as e:
                reason = "Forecast unavailable (" + type(e).__name__ + ")"
            if attempt < self.MAX_RETRIES:
                await asyncio.sleep(2 ** (attempt - 1))
        raise ForecastFailure(reason)

    # ── Parsing ───────────────────────────────────────────────────────────────

    def _parse(self, lat: float, lon: float, data: dict) -> list[TelemetryRecord]:
        now = datetime.now(timezone.utc)
        daily = data.get("daily") or {}
        hourly = data.get("hourly") or {}
        dates = daily.get("time") or []
        period = {"start": dates[0], "end": dates[-1]} if dates else {}
        records = []

        def add(name, value, unit, count, expected):
            records.append(TelemetryRecord(
                source=self.SOURCE_NAME, variable=name, lat=lat, lon=lon,
                value=round(value, 4), unit=unit, timestamp=now,
                confidence=count / expected, freshness_hours=0,
                metadata={"valid_samples": count, "expected_samples": expected,
                          "model": "ecmwf_ifs025", "period": period},
            ))

        maximum = self._safe_list(daily.get("temperature_2m_max"))
        if maximum and maximum[0] is not None:
            add("temperature_2m_max", maximum[0], "degC", 1, 1)
        rain = self._safe_list(daily.get("precipitation_sum"))
        if len(rain) == 7 and all(v is not None and v >= 0 for v in rain):
            add("precipitation_sum", sum(rain), "mm", 7, 7)
        for field, label, threshold in (
            ("temperature_2m", "heat_stress_prob_7d", 35),
            ("wind_gusts_10m", "extreme_wind_prob_7d", 25),
        ):
            values = [v for v in self._safe_list(hourly.get(field))[:168] if v is not None]
            if values:
                add(label, sum(v > threshold for v in values) / len(values),
                    "fraction of valid hours", len(values), 168)
        winds = [v for v in self._safe_list(hourly.get("wind_speed_10m"))[:24]
                 if v is not None and v >= 0]
        if winds:
            add("wind_speed_ms", sum(winds) / len(winds), "m/s", len(winds), 24)
        return records

    @staticmethod
    def _safe_list(val) -> list:
        if not isinstance(val, list):
            return []
        return [v if type(v) in (int, float) and math.isfinite(v) else None for v in val]
