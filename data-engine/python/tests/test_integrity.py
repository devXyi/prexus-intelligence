"""Offline v0.4 regressions. No network or provider credentials required."""
import asyncio
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from adapters.base import TelemetryRecord
from adapters.carbon_monitor import CarbonMonitorAdapter
from adapters.open_meteo import OpenMeteoAdapter
from core.observations import SOURCES, envelope, ingest
from layer3.preprocessor import GeospatialPreprocessor
from layer4.feature_store import FeatureStore
from layer5.engine import InsufficientEvidence, RiskEngine


class IntegrityTests(unittest.TestCase):
    def test_no_imputation_or_stale_tiles(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(FeatureStore, "FEATURE_DB", Path(tmp)/"features"):
            pre = GeospatialPreprocessor()
            store = FeatureStore(pre)
            def reading(name, value, age=0):
                return TelemetryRecord("fixture", name, 19, 73, value, "test",
                                       datetime.now(timezone.utc)-timedelta(hours=age), 1, age)
            rows = [reading("wind_speed_ms", 0.0), reading("ndvi", float("nan")),
                    reading("co2_intensity_norm", 1, 48), reading("soil_moisture", None)]
            f = store.extract("a", 19, 73, "IND", rows)
            self.assertEqual(f.wind_speed_ms, 0)
            self.assertIsNone(f.ndvi)
            self.assertIsNone(f.co2_intensity_norm)
            self.assertIsNone(f.flood_susceptibility)
            self.assertIsNone(store.get_feature_snapshot(f)["drought_index"])
            self.assertIsNone(store.get_cached("a").fire_prob_100km)
            with self.assertRaises(InsufficientEvidence):
                RiskEngine().score_asset("a", f)
            empty = store.extract("a", 19, 73, "IND", [])
            self.assertIsNone(empty.wind_speed_ms)
            self.assertFalse(empty.sources)

    def test_denied_providers_never_dispatch(self):
        async def forbidden(*args):
            raise AssertionError("provider was called")
        with patch.dict(os.environ, {"RENDER":"true", "METEORIUM_USAGE":"noncommercial",
                                     "CDS_KEY":"fixture"}, clear=True):
            for key in SOURCES:
                block = asyncio.run(ingest(key, forbidden, 0, 0))
                self.assertEqual(block["status"], "not_configured")
            self.assertEqual(SOURCES["era5"].admission("era5"), "licence_not_confirmed")
            self.assertEqual(asyncio.run(CarbonMonitorAdapter().fetch(0, 0)), [])

    def test_partial_coverage_and_expiry(self):
        now = datetime.now(timezone.utc)
        fire = {"status":"partial", "count":0, "fires":[], "fetched_at":now.isoformat()}
        failed = {"status":"error"}
        obj = envelope(0, 0, fire, failed, failed, now)
        self.assertEqual(obj["status"], "partial")
        self.assertIsNone(obj["firms"]["count"])
        self.assertIsNone(obj["firms"]["max_frp_mw"])
        self.assertEqual(fire["count"], 0)
        self.assertEqual(len(obj["evidence"][0]["normalized_sha256"]), 64)
        self.assertEqual(obj["evidence"][1]["data_class"], "UNAVAILABLE")
        stale = envelope(0, 0, fire, failed, failed, now + timedelta(minutes=10))
        self.assertEqual(stale["status"], "unavailable")
        self.assertNotIn("fires", stale["firms"])
        self.assertEqual(stale["evidence"][0]["data_class"], "STALE")
        clear = envelope(0, 0, dict(fire,status="live"), failed, failed, now)
        self.assertEqual(clear["firms"]["count"], 0)
        self.assertNotEqual(clear["evidence"][0]["normalized_sha256"], obj["evidence"][0]["normalized_sha256"])

    def test_forecast_preserves_observed_zero_without_inventing_a_baseline(self):
        rows = OpenMeteoAdapter()._parse(0, 0, {"daily":{"precipitation_sum":[0]*7},
                                           "hourly":{"temperature_2m":[None, 38]}})
        values = {r.variable:r for r in rows}
        self.assertEqual(values["precipitation_sum"].value, 0)
        self.assertEqual(values["heat_stress_prob_7d"].metadata["valid_samples"], 1)
        self.assertNotIn("temp_anomaly_c", values)

    def test_reanalysis_cannot_mask_missing_fields(self):
        now = datetime.now(timezone.utc)
        era = {"status": "live", "period":{"start":"2026-01-01", "end":"2026-01-07"},
               "latest_date":"2026-01-07", "temp_mean_c":22.0, "retrieved_at":now.isoformat()}
        self.assertEqual(envelope(0, 0, {}, {}, era, now)["era5"]["status"], "partial")
        era["latest_date"] = "2025-01-01"
        self.assertEqual(envelope(0, 0, {}, {}, era, now)["era5"]["status"], "stale")

    def test_api_without_providers(self):
        from layer6.api import app
        from fastapi.testclient import TestClient
        with patch.dict(os.environ, {"ENGINE_SECRET":"s"*40}, clear=True), TestClient(app) as client:
            headers = {"Authorization":"Bearer " + "s"*40}
            body = {"lat":0, "lon":0}
            self.assertEqual(client.post("/api/v1/observations", json=body).status_code, 401)
            for route in ["/api/v1/observations", "/telemetry"]:
                r = client.post(route, headers=headers, json=body)
                self.assertEqual(r.status_code, 200)
                self.assertEqual(r.json()["status"], "unavailable")
                self.assertEqual(r.json()["schema_version"], "1.0")
                self.assertEqual(len(r.json()["evidence"]), 3)
            result = client.post("/risk/asset", json=dict(body, asset_id="test"), headers=headers)
            self.assertEqual(result.status_code, 503)
            self.assertIsNone(result.json()["result"])
            scenario = client.post("/risk/simulate", json={"seed":42}, headers=headers).json()
            self.assertEqual(scenario["data_class"], "ILLUSTRATIVE")
            self.assertIn("composite_risk", scenario["default_inputs"])
