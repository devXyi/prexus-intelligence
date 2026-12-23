"""
layer4/feature_store.py
Meteorium Engine — LAYER 4: Asset-Level Feature Store
Bridges raw geospatial tiles (Layer 3) to per-asset intelligence vectors.
For each registered asset: extract all environmental signals,
construct feature vector, compute confidence, cache for risk engine.
"""

import math
from dataclasses import fields
import hashlib
import json
import logging
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from typing import Optional

from core.config import STORE_DIR, H3_RESOLUTION_ASSET
from core.models import AssetFeatures, TelemetryRecord
from layer3.preprocessor import GeospatialPreprocessor

logger = logging.getLogger("meteorium.layer4")


class FeatureStore:
    """
    Layer 4: Per-asset intelligence vectors.

    Workflow:
      1. receive fresh TelemetryRecords from Layer 1 workers
      2. convert to H3-indexed tiles via Layer 3 preprocessor
      3. extract structured AssetFeatures vector
      4. cache in feature_cache table
      5. Layer 5 risk engine reads from here
    """

    FEATURE_DB = STORE_DIR / "features.db"

    def __init__(self, preprocessor: GeospatialPreprocessor):
        self.preprocessor = preprocessor
        self._init_cache()

    def _init_cache(self):
        with self._conn() as conn:
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS asset_features (
                    asset_id      TEXT PRIMARY KEY,
                    h3_index      TEXT,
                    lat           REAL,
                    lon           REAL,
                    country_code  TEXT,
                    features_json TEXT NOT NULL,
                    sources_json  TEXT,
                    confidence    REAL,
                    computed_at   TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_af_computed
                ON asset_features(computed_at DESC);
            """)
            conn.commit()

    @contextmanager
    def _conn(self):
        conn = sqlite3.connect(self.FEATURE_DB)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        try:
            yield conn
        finally:
            conn.close()

    @staticmethod
    def _h3_index_as_int(h3_idx: str) -> int:
        """Return a stable integer representation for real H3 or fallback cells."""
        if not h3_idx:
            return 0

        # H3 cell indexes are hexadecimal strings in the normal H3 path.
        if not h3_idx.startswith("grid_"):
            try:
                return int(h3_idx, 16)
            except ValueError:
                pass

        # The dependency-free Layer 3 fallback uses strings such as
        # grid_26.80_80.90_r7. Never attempt to parse the whole string as int;
        # keep a stable 64-bit identifier instead.
        digest = hashlib.sha256(h3_idx.encode("utf-8")).digest()
        return int.from_bytes(digest[:8], byteorder="big", signed=False)

    # ── Main extraction ────────────────────────────────────────────────────────

    def extract(
        self,
        asset_id:     str,
        lat:          float,
        lon:          float,
        country_code: str,
        telemetry:    list[TelemetryRecord],
        scenario:     str = "baseline",
    ) -> AssetFeatures:
        """
        Extract a complete AssetFeatures vector from fresh TelemetryRecords.
        This is the bridge between raw telemetry and risk scoring.
        """
        now = datetime.now(timezone.utc)

        # Raw values are not interchangeable with normalized, unversioned tile data.
        valid = [r for r in telemetry if r.source and r.unit and
                 type(r.value) in (int, float) and math.isfinite(r.value) and
                 r.metadata.get("status") not in {"unavailable", "stale", "partial"} and
                 isinstance(r.timestamp, datetime) and r.timestamp.tzinfo is not None and 0 <= (now-r.timestamp).total_seconds() < 86400 and
                 type(r.freshness_hours) in (float, int) and 0 <= r.freshness_hours < 24 and r.lat == lat and r.lon == lon and
                 r.metadata.get("valid_samples") == r.metadata.get("expected_samples")]
        self.preprocessor.process_telemetry(valid, lat, lon)
        flat, sources = {}, {}
        for rec in sorted(valid, key=lambda r: r.timestamp):
            flat[rec.variable] = rec.value
            sources[rec.variable] = rec.source

        # Step 4: Construct AssetFeatures
        h3_idx = self.preprocessor.lat_lon_to_h3(lat, lon)

        features = AssetFeatures(
            asset_id     = asset_id,
            h3_index     = self._h3_index_as_int(h3_idx),
            lat          = lat,
            lon          = lon,
            country_code = country_code,

            # Physical hazards
            temp_anomaly_c       = flat.get("temp_anomaly_c"),
            precip_anomaly_pct   = flat.get("precip_anomaly_pct"),
            heat_stress_prob     = flat.get("heat_stress_prob_7d"),
            drought_index        = flat.get("drought_index"),
            extreme_wind_prob    = flat.get("extreme_wind_prob_7d"),
            fire_prob_25km       = flat.get("fire_prob_25km"),
            fire_prob_100km      = flat.get("fire_prob_100km"),
            fire_hazard_score    = flat.get("fire_hazard_score"),
            flood_susceptibility = self._estimate_flood(flat),
            soil_moisture        = flat.get("soil_moisture"),
            wind_speed_ms        = flat.get("wind_speed_ms"),

            # Transition risk
            co2_intensity_norm    = flat.get("co2_intensity_norm"),
            transition_risk_score = flat.get("transition_risk_score"),
            carbon_policy_risk    = flat.get("carbon_policy_risk"),
            emissions_yoy_pct     = flat.get("emissions_yoy_change_pct"),

            # Scenario projections (from CMIP6 tiles if available)
            temp_delta_2050_c      = flat.get("temp_projection_2050"),
            extreme_heat_days_2050 = flat.get("extreme_heat_days_2050"),
            precip_change_2050_pct = flat.get("precip_projection_2050"),

            burn_scar_signal = flat.get("burn_scar_signal"),
            vegetation_stress = flat.get("vegetation_stress"),
            ndvi = flat.get("ndvi"),
            flood_signal = flat.get("flood_signal"),
            sea_level = flat.get("sea_level"),
            sources     = sources,
            computed_at = now,
            confidence  = None,
        )

        # Step 5: Cache it
        self._cache(features)
        return features

    def _estimate_flood(self, flat: dict) -> Optional[float]:
        """Estimate flood susceptibility from available signals."""
        precip_anom = flat.get("precip_anomaly_pct")
        soil        = flat.get("soil_moisture")
        if precip_anom is None or soil is None:
            return None
        flood_from_precip = max(0.0, precip_anom / 100.0) * 0.7
        soil_sat          = max(0.0, (soil - 0.3) / 0.4)
        return min(1.0, flood_from_precip + soil_sat * 0.3)

    def _cache(self, features: AssetFeatures):
        attrs = {f.name for f in fields(features)} - {
            "asset_id", "h3_index", "lat", "lon", "country_code", "computed_at", "sources", "confidence"
        }
        feat_dict = {k: getattr(features, k) for k in attrs}
        feat_dict["_schema"] = "nullable-v1"
        with self._conn() as conn:
            conn.execute("""
                INSERT OR REPLACE INTO asset_features
                (asset_id, h3_index, lat, lon, country_code,
                 features_json, sources_json, confidence, computed_at)
                VALUES (?,?,?,?,?,?,?,?,?)
            """, (
                features.asset_id,
                str(features.h3_index),
                features.lat,
                features.lon,
                features.country_code,
                json.dumps(feat_dict),
                json.dumps(features.sources),
                features.confidence,
                features.computed_at.isoformat(),
            ))
            conn.commit()

    def get_cached(
        self,
        asset_id: str,
        max_age_hours: float = 6.0,
    ) -> Optional[AssetFeatures]:
        """Retrieve cached features if fresh enough."""
        since = (datetime.now(timezone.utc) - timedelta(hours=max_age_hours)).isoformat()
        with self._conn() as conn:
            row = conn.execute("""
                SELECT * FROM asset_features
                WHERE asset_id = ? AND computed_at >= ?
            """, (asset_id, since)).fetchone()

        if not row:
            return None

        feat_dict = json.loads(row["features_json"])
        if feat_dict.pop("_schema", None) != "nullable-v1":
            return None  # old caches cannot distinguish missing from imputed values
        sources   = json.loads(row["sources_json"] or "{}")
        computed  = datetime.fromisoformat(row["computed_at"])

        try:
            cached_h3 = int(row["h3_index"])
        except (TypeError, ValueError):
            cached_h3 = 0

        f = AssetFeatures(
            asset_id             = row["asset_id"],
            h3_index             = cached_h3,
            lat                  = row["lat"],
            lon                  = row["lon"],
            country_code         = row["country_code"],
            sources              = sources,
            computed_at          = computed,
            confidence           = row["confidence"],
            **{k: v for k, v in feat_dict.items() if hasattr(AssetFeatures, k)},
        )
        return f

    def get_feature_snapshot(self, features: AssetFeatures) -> dict:
        """Compact snapshot for API response."""
        return {f.name: getattr(features, f.name) for f in fields(features)
                if f.name not in {"asset_id", "h3_index", "lat", "lon", "country_code",
                                  "computed_at", "confidence", "sources"}}

    def stats(self) -> dict:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT COUNT(*) as n, MAX(computed_at) as latest FROM asset_features"
            ).fetchone()
        return {"cached_assets": row["n"], "latest_computed": row["latest"]}

