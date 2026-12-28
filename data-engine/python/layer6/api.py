"""
layer6/api.py
Meteorium Engine — LAYER 6: API & Intelligence Delivery
Full FastAPI service. Orchestrates all 7 layers on each request.
Every response includes provenance, freshness, and confidence metadata.

FIXES:
 - CORS: removed wildcard+credentials combo (invalid); explicit origin list
 - response caching is scoped to the authenticated gateway
"""

import asyncio
import logging
import os
import sys
import time
from contextlib import asynccontextmanager
from collections import OrderedDict
from datetime import datetime, timezone
from typing import Optional

import uvicorn
from fastapi import APIRouter, FastAPI, HTTPException, Depends, Header, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, validator

# ── Path setup ────────────────────────────────────────────────────────────────
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from core.config import (
    API_HOST, API_PORT, API_WORKERS, API_RELOAD,
    MONTE_CARLO_DRAWS
)
from core.security import assert_auth_configured, require_engine_auth
from adapters.era5_cds import ERA5Service
from layer1.workers import WorkerRegistry
from layer2.lake import DataLake
from layer3.preprocessor import GeospatialPreprocessor
from layer4.feature_store import FeatureStore
from layer5.engine import RiskEngine, RUST_AVAILABLE, InsufficientEvidence
from core.observations import ingest, envelope, catalog
from layer6.lab import api as lab_api

logging.basicConfig(
    level   = logging.INFO,
    format  = "%(asctime)s [%(name)s] %(levelname)s: %(message)s",
)
logger = logging.getLogger("meteorium.layer6")
# HTTPX logs full signed storage URLs at INFO.
logging.getLogger("httpx").setLevel(logging.WARNING)

# ─── Globals ──────────────────────────────────────────────────────────────────
_lake:     Optional[DataLake]               = None
_preproc:  Optional[GeospatialPreprocessor] = None
_store:    Optional[FeatureStore]           = None
_workers:  Optional[WorkerRegistry]        = None
_engine:   Optional[RiskEngine]            = None
_era5:     Optional[ERA5Service]            = None
_live_cache = OrderedDict()
_pending: dict = {}
_MAX_FETCHES = 24
_MAX_BLOCKS = 256


# ─── Startup / shutdown ───────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    global _lake, _preproc, _store, _workers, _engine, _era5

    assert_auth_configured()   # fail closed: no secret → no boot

    logger.info("╔══════════════════════════════════════╗")
    logger.info("║  METEORIUM ENGINE v2.0 — STARTING    ║")
    logger.info("╚══════════════════════════════════════╝")

    _lake    = DataLake()
    _preproc = GeospatialPreprocessor()
    _store   = FeatureStore(_preproc)
    _workers = WorkerRegistry(_lake)
    _engine  = RiskEngine(n_draws=MONTE_CARLO_DRAWS)
    _era5    = ERA5Service()

    logger.info(f"✓ Layer 2: Data Lake ready")
    logger.info(f"✓ Layer 3: Preprocessor ready")
    logger.info(f"✓ Layer 4: Feature Store ready")
    logger.info(f"✓ Layer 5: Risk Engine ready — Rust: {RUST_AVAILABLE}")
    logger.info(f"✓ Layer 6: API ready on {API_HOST}:{API_PORT}")
    logger.info(f"✓ Monte Carlo draws: {MONTE_CARLO_DRAWS:,}")

    _live_cache.clear()
    try:
        yield
    finally:
        tasks = list(_pending.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        _pending.clear()
        _live_cache.clear()
        await _era5.close()
        logger.info("Meteorium Engine shutting down.")


# ─── App ──────────────────────────────────────────────────────────────────────

app = FastAPI(
    title       = "Meteorium Engine",
    description = "Prexus Intelligence — 7-Layer Climate Risk Intelligence System",
    version     = "2.1.0",
    lifespan    = lifespan,
    docs_url    = "/docs"  if os.environ.get("ENGINE_ENABLE_DOCS") == "1" else None,
    redoc_url   = None,
    openapi_url = "/openapi.json" if os.environ.get("ENGINE_ENABLE_DOCS") == "1" else None,
)

# The engine is called by the Go gateway (server-to-server). Browsers must NOT
# talk to it directly: it holds no user sessions and requires the shared secret.
# Set ENGINE_CORS_ORIGINS only for local tooling; credentials are never allowed.
_ALLOWED_ORIGINS = [o.strip() for o in os.environ.get("ENGINE_CORS_ORIGINS", "").split(",") if o.strip()]
if _ALLOWED_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins     = _ALLOWED_ORIGINS,
        allow_credentials = False,
        allow_methods     = ["GET", "POST"],
        allow_headers     = ["Authorization", "Content-Type"],
    )


# ─── Request / response models ────────────────────────────────────────────────

class AssetRiskRequest(BaseModel):
    asset_id:     str   = Field(...,   example="MUM-PORT-001")
    lat:          float = Field(...,   ge=-90,  le=90,    example=18.93)
    lon:          float = Field(...,   ge=-180, le=180,   example=72.83)
    country_code: str   = Field("IND", min_length=2, max_length=3)
    value_mm:     float = Field(10.0,  gt=0, le=1_000_000)
    asset_type:   str   = Field("infrastructure")
    scenario:     str   = Field("baseline")
    horizon_days: int   = Field(365,   ge=1,  le=3650)
    use_cache:    bool  = Field(True)

    @validator("scenario")
    def valid_scenario(cls, v):
        valid = {"ssp119","paris","ssp245","baseline","ssp370","ssp585","failed"}
        if v not in valid:
            raise ValueError(f"scenario must be one of {valid}")
        return v

    @validator("country_code")
    def upper_cc(cls, v):
        return v.upper()


class PortfolioAsset(BaseModel):
    asset_id:     str
    lat:          float
    lon:          float
    country_code: str   = "IND"
    value_mm:     float = 10.0
    asset_type:   str   = "infrastructure"
    horizon_days: int   = 30


class PortfolioRequest(BaseModel):
    assets:       list[PortfolioAsset]
    scenario:     str = "baseline"
    horizon_days: int = Field(30, ge=1, le=365)


class AIRequest(BaseModel):
    prompt: str = Field(..., max_length=4000)
    model:  str = "gemini"


class ChatMessage(BaseModel):
    role:    str
    content: str


class ChatRequest(BaseModel):
    messages: list[ChatMessage]
    model:    str = "gemini"


# ─── Auth ─────────────────────────────────────────────────────────────────────

# Backwards-compatible alias: per-route Depends(_verify) now uses the fail-closed check.
_verify = require_engine_auth

protected = APIRouter(dependencies=[Depends(require_engine_auth)])


# ─── Health ───────────────────────────────────────────────────────────────────

@app.exception_handler(InsufficientEvidence)
async def incomplete_assessment(request, exc):
    return JSONResponse(status_code=503, content={
        "schema_version": "1.0", "data_class": "UNAVAILABLE", "status": "unavailable",
        "result": None, "calibrated": False, "missing": exc.missing,
        "error": "Required assessment inputs unavailable.",
    })


@app.get("/health")
async def health():
    return {"status": "ok", "service": "meteorium-engine", "version": "2.1.0"}


@protected.get("/risk/health")
async def risk_health():
    """Full system health across all 7 layers."""
    return {
        "status":         "ok",
        "rust_engine":    RUST_AVAILABLE,
        "monte_carlo_n":  _engine.n_draws if _engine else 0,
        "workers":        _workers.health_report() if _workers else {},
        "lake_stats":     _lake.stats()    if _lake    else {},
        "layer3_stats":   _preproc.stats() if _preproc else {},
        "layer4_stats":   _store.stats()   if _store   else {},
        "timestamp":      datetime.now(timezone.utc).isoformat(),
    }


# ─── Layer 0 — source catalogue ───────────────────────────────────────────────

@protected.get("/sources")
async def list_sources():
    """Layer 0: Return full source registry."""
    from layer0.sources import REGISTRY, FREE_SOURCES, KEYED_SOURCES
    return {
        "inventory_only": True,
        "connectors": catalog(),
        "total":        len(REGISTRY),
        "free":         len(FREE_SOURCES),
        "keyed":        len(KEYED_SOURCES),
        "sources": [
            {
                "id":            s.id,
                "name":          s.name,
                "agency":        s.agency,
                "type":          s.type,
                "format":        s.format,
                "update_hours":  s.update_freq_hours,
                "requires_key":  s.requires_key,
                "resolution_km": s.resolution_km,
                "coverage":      s.coverage,
                "notes":         s.notes,
            }
            for s in REGISTRY.values()
        ]
    }


# ─── Live telemetry (what the dashboard shows) ────────────────────────────────

LIVE_TTL_SEC     = 600
LIVE_TIMEOUT_SEC = 25    # stays under the gateway's 35 s per-attempt timeout


class TelemetryRequest(BaseModel):
    lat: float = Field(..., ge=-90,  le=90)
    lon: float = Field(..., ge=-180, le=180)


async def _fire_block(lat: float, lon: float) -> dict:
    try:
        found, instruments, radius = await asyncio.wait_for(
            _workers.workers["firms"].detections(lat, lon), LIVE_TIMEOUT_SEC)
    except asyncio.TimeoutError:
        return {"status": "error", "error": "NASA FIRMS did not answer in time"}
    except Exception as e:
        if "is not set" in str(e):
            return {"status": "not_configured", "error": "NASA FIRMS access is not configured"}
        logger.warning("FIRMS scan failed (%s)", type(e).__name__)
        reason = {
            "Invalid MAP_KEY": "NASA FIRMS rejected the configured map key",
            "Malformed MAP_KEY setting": "NASA FIRMS map key format is invalid",
            "FIRMS HTTP 429": "NASA FIRMS quota reached. Try again later.",
            "FIRMS returned an invalid CSV header": "NASA FIRMS did not return a detection table",
            "Invalid FIRMS observation": "NASA FIRMS returned an invalid observation",
        }.get(str(e), "NASA FIRMS unavailable. Check the map key and quota.")
        return {"status": "error", "error": reason}

    nearest = sorted(found, key=lambda d: d["distance_km"])
    return {
        "status":          "live" if all(v == "ok" for v in instruments.values()) else "partial",
        "lookback_days":   2,
        "radius_km":       radius,
        "count":           len(found),
        "max_frp_mw":      max((d["frp"] for d in found), default=0.0),
        "nearest_km":      nearest[0]["distance_km"] if nearest else None,
        "latest_acquired": max(d["acq_dt"] for d in found).isoformat() if found else None,
        "instruments":     {k: "ok" if v == "ok" else "error" for k, v in instruments.items()},
        "fires": [
            {"lat": d["lat"], "lon": d["lon"], "frp": d["frp"], "distance_km": d["distance_km"],
             "acquired": d["acq_dt"].isoformat(), "instrument": d["instrument"]}
            for d in nearest[:200]
        ],
    }


async def _weather_block(lat: float, lon: float) -> dict:
    worker = _workers.workers["open_meteo"]
    try:
        records = await asyncio.wait_for(worker.fetch_features(lat, lon), LIVE_TIMEOUT_SEC)
    except asyncio.TimeoutError:
        return {"status": "error", "error": "Open-Meteo did not answer in time"}
    if not records:
        reason = "Open-Meteo returned no usable forecast"
        error = worker.health().get("last_err") if hasattr(worker, "health") else None
        if error == "Forecast run expired":
            return {"status": "stale", "error": "No recent Open-Meteo forecast run"}
        if error == "Forecast HTTP 429":
            reason = "Open-Meteo quota reached. Try again later."
        return {"status": "error", "error": reason}
    if records[0].metadata.get("channel") == "open_data":
        from adapters.open_meteo_data import weather_block
        return weather_block(records)
    period = records[0].metadata.get("period", {})
    try:
        start = datetime.fromisoformat(period["start"]).date()
        end = datetime.fromisoformat(period["end"]).date()
    except (TypeError, KeyError, ValueError):
        return {"status": "error", "error": "Forecast dates unavailable"}
    if not start <= datetime.now(timezone.utc).date() <= end:
        return {"status": "stale", "error": "Forecast outside the current date range"}
    incomplete = len(records) < 5 or (end - start).days != 6 or any(
        r.metadata.get("valid_samples") != r.metadata.get("expected_samples") for r in records)
    return {"status": "partial" if incomplete else "live",
            "period": period, "quality_flags": ["incomplete_forecast"] if incomplete else [],
            "readings": [
        {"variable": r.variable, "value": r.value, "unit": r.unit, "detail": r.metadata}
        for r in records
    ]}


async def _fetch_block(key, fetch) -> dict:
    """One bounded request per exact location and source, independent of client lifetime."""
    try:
        try:
            block = await fetch(key[1], key[2])
        except Exception as exc:
            logger.warning("Telemetry source %s failed (%s)", key[0], type(exc).__name__)
            block = {"status": "error", "error": "Source temporarily unavailable"}
        block["fetched_at"] = datetime.now(timezone.utc).isoformat()
        # Cool down failures briefly so a provider outage does not exhaust its quota.
        ttl = LIVE_TTL_SEC if block["status"] == "live" else 30
        _live_cache[key] = (block, time.monotonic() + ttl)
        if len(_live_cache) > _MAX_BLOCKS:
            _live_cache.popitem(last=False)
        return block
    finally:
        _pending.pop(key, None)


async def _cached_block(name: str, lat: float, lon: float, fetch) -> dict:
    key = (name, lat, lon)
    hit = _live_cache.get(key)
    if hit and hit[1] > time.monotonic():
        _live_cache.move_to_end(key)
        return hit[0]
    if key not in _pending:
        if len(_pending) >= _MAX_FETCHES:
            return {"status": "error", "error": "Source busy. Retry shortly."}
        _pending[key] = asyncio.create_task(_fetch_block(key, fetch))
    return await asyncio.shield(_pending[key])


@protected.post("/api/v1/observations")
@protected.post("/telemetry")
async def telemetry(req: TelemetryRequest):
    """Authenticated point lookup. Check each source policy before cache or egress."""
    async def lookup(key, loader):
        async def fetch(lat, lon):
            return await _cached_block(key, lat, lon, loader)
        return await ingest(key, fetch, req.lat, req.lon)

    async def history(lat, lon):
        return _era5.status(lat, lon)

    fires, weather, era5 = await asyncio.gather(
        lookup("firms", _fire_block), lookup("open_meteo", _weather_block),
        ingest("era5", history, req.lat, req.lon),
    )
    return envelope(req.lat, req.lon, fires, weather, era5)


# ─── Main risk endpoints ──────────────────────────────────────────────────────

@protected.post("/risk/asset")
async def score_asset(
    req: AssetRiskRequest,
    _:   bool = Depends(_verify),
):
    """
    Full 7-layer pipeline for a single asset.
    Layer 1 → 2 → 3 → 4 → 5 → response.
    """
    start = time.perf_counter()

    # The gateway already scopes its response cache by caller and full input.
    # Never share a second result cache keyed by the user-supplied asset ID.
    logger.info("[/risk/asset] scenario=%s horizon=%dd", req.scenario, req.horizon_days)

    # ── Layer 1: Fetch telemetry ───────────────────────────────────────────────
    telemetry = await _workers.fetch_all_features(
        req.lat, req.lon, req.country_code
    )

    if not telemetry:
        raise InsufficientEvidence(["telemetry"])

    # ── Layer 4: Extract features ─────────────────────────────────────────────
    features = _store.extract(
        asset_id     = req.asset_id,
        lat          = req.lat,
        lon          = req.lon,
        country_code = req.country_code,
        telemetry    = telemetry,
        scenario     = req.scenario,
    )

    # ── Layer 5: Score ────────────────────────────────────────────────────────
    result = _engine.score_asset(
        asset_id     = req.asset_id,
        features     = features,
        asset_type   = req.asset_type,
        value_mm     = req.value_mm,
        scenario     = req.scenario,
        horizon_days = req.horizon_days,
    )

    elapsed_ms = (time.perf_counter() - start) * 1000

    response = {
        **result.to_dict(),
        "telemetry_records": len(telemetry),
        "elapsed_ms":        round(elapsed_ms, 1),
        "from_cache":        False,
        "data_class": "ILLUSTRATIVE", "schema_version": "1.0",
        "confidence": None, "sources": features.sources,
        "calibrated":        False,
        "disclaimer":        "Illustrative model. No validation against observed losses.",
        "pipeline": {
            "layer1": f"{len(telemetry)} records from {len({r.source for r in telemetry})} sources",
            "layer3": "H3 tiles updated",
            "layer4": "Inputs present. Accuracy unvalidated.",
            "layer5": f"engine={result.engine}",
        }
    }

    return response


@protected.post("/risk/portfolio")
async def score_portfolio(
    req: PortfolioRequest,
    _:   bool = Depends(_verify),
):
    """Portfolio risk with correlated Monte Carlo."""
    if not req.assets:
        raise HTTPException(400, "assets cannot be empty")
    if len(req.assets) > 200:
        raise HTTPException(400, "max 200 assets per request")

    start = time.perf_counter()
    logger.info(f"[/risk/portfolio] {len(req.assets)} assets, scenario={req.scenario}")

    BATCH = 10
    asset_scores = []

    for i in range(0, len(req.assets), BATCH):
        batch = req.assets[i:i + BATCH]

        async def score_one(a=None):
            tel = await _workers.fetch_all_features(
                a.lat, a.lon, a.country_code
            )
            if not tel:
                raise InsufficientEvidence(["telemetry"])
            feat = _store.extract(
                asset_id=a.asset_id, lat=a.lat, lon=a.lon,
                country_code=a.country_code, telemetry=tel,
            )
            r = _engine.score_asset(
                asset_id=a.asset_id, features=feat,
                asset_type=a.asset_type, value_mm=a.value_mm,
                scenario=req.scenario, horizon_days=a.horizon_days,
            )
            return {
                "asset_id":        a.asset_id,
                "physical_risk":   r.physical_risk,
                "transition_risk": r.transition_risk,
                "composite_risk":  r.composite_risk,
                "value_mm":        a.value_mm,
                "type":            a.asset_type,
            }

        batch_results = await asyncio.gather(
            *[score_one(a) for a in batch],
            return_exceptions=True,
        )
        for r in batch_results:
            if isinstance(r, InsufficientEvidence):
                raise r
            if not isinstance(r, dict):
                raise HTTPException(503, "Portfolio incomplete. An asset could not be scored.")
            asset_scores.append(r)

    portfolio = _engine.score_portfolio(asset_scores, req.scenario)
    elapsed   = (time.perf_counter() - start) * 1000

    return {
        **portfolio.to_dict(),
        "calibrated": False, "data_class": "ILLUSTRATIVE", "confidence": None,
        "elapsed_ms": round(elapsed, 1),
    }


@protected.post("/risk/stress-test")
async def stress_test(
    req: AssetRiskRequest,
    _:   bool = Depends(_verify),
):
    """SSP scenario stress test for a single asset."""
    if not RUST_AVAILABLE:
        raise HTTPException(503, "Stress test requires Rust engine")

    tel      = await _workers.fetch_all_features(req.lat, req.lon, req.country_code)
    features = _store.extract(
        req.asset_id, req.lat, req.lon, req.country_code, tel
    )
    base = _engine.score_asset(
        req.asset_id, features, req.asset_type, req.value_mm, req.scenario, req.horizon_days
    )

    import meteorium_engine as rust
    scenarios = rust.stress_test_scenarios(
        base.physical_risk, base.transition_risk,
        req.value_mm, req.asset_type,
        min(_engine.n_draws, 5000),
    )

    return {
        "calibrated": False, "data_class": "ILLUSTRATIVE",
        "asset_id": req.asset_id,
        "scenarios": [
            {"label": l, "composite_risk": round(c, 4),
             "var_95": round(v, 4), "expected_loss_mm": round(loss, 2)}
            for l, c, v, loss in scenarios
        ],
        "computed_at": datetime.now(timezone.utc).isoformat(),
    }


@protected.post("/risk/histogram")
async def loss_histogram(
    req: AssetRiskRequest,
    _:   bool = Depends(_verify),
):
    """Loss distribution histogram for visualization."""
    if not RUST_AVAILABLE:
        raise HTTPException(503, "Histogram requires Rust engine")

    tel      = await _workers.fetch_all_features(req.lat, req.lon, req.country_code)
    features = _store.extract(req.asset_id, req.lat, req.lon, req.country_code, tel)
    base     = _engine.score_asset(
        req.asset_id, features, req.asset_type, req.value_mm, req.scenario, req.horizon_days
    )

    import meteorium_engine as rust
    buckets = rust.loss_histogram(
        base.physical_risk, base.transition_risk,
        req.value_mm, req.scenario,
        min(_engine.n_draws, 5000),
    )

    return {
        "calibrated": False, "data_class": "ILLUSTRATIVE",
        "asset_id": req.asset_id,
        "histogram": [
            {"lower": b[0], "upper": b[1], "frequency": round(b[2], 6)}
            for b in buckets
        ],
    }


# ─── Lake / manifest endpoints ────────────────────────────────────────────────

@protected.get("/lake/stats")
async def lake_stats(_: bool = Depends(_verify)):
    """Layer 2: Data lake statistics."""
    return _lake.stats()


@protected.get("/lake/files")
async def lake_files(
    source_id:    Optional[str]   = None,
    since_hours:  Optional[float] = 24.0,
    _:            bool = Depends(_verify),
):
    """Layer 2: List files in data lake."""
    entries = _lake.list_files(source_id=source_id, since_hours=since_hours)
    return {
        "count": len(entries),
        "files": [
            {
                "lake_id":    e.lake_id,
                "source_id":  e.source_id,
                "file_path":  e.file_path,
                "size_mb":    e.file_size_mb,
                "deposited":  e.deposited_at.isoformat(),
            }
            for e in entries
        ]
    }


# ─── AI endpoints (moved) ─────────────────────────────────────────────────────
# LLM calls now live ONLY in the Go gateway (one place for keys, model
# allowlist, quotas, audit and the air-gap `*_BASE_URL` switch). The engine
# holds no LLM credentials.

@protected.post("/analyze")
@protected.post("/chat")
async def ai_moved():
    raise HTTPException(410, "AI endpoints moved to the API gateway (/analyze, /chat, /claude)")


# ─── Event simulation (CAT v0) ────────────────────────────────────────────────

class SimulateRequest(BaseModel):
    asset_id:        str   = Field("asset", max_length=64)
    asset_type:      str   = Field("infrastructure", max_length=40)
    scenario:        str   = Field("flood", description="flood | wildfire | heat | drought")
    intensity:       float = Field(0.5, ge=0.0, le=1.0)
    duration_days:   float = Field(7.0, ge=0.0, le=365.0)
    rcp_year:        int   = Field(2030, ge=2023, le=2100)
    rcp_scenario:    str   = Field("rcp85")
    value_usd_mm:    float = Field(10.0, gt=0, le=1_000_000)
    composite_risk:  float = Field(0.5, ge=0.0, le=1.0)
    seed:            Optional[int] = Field(None, ge=0, le=2**32 - 1)

    @validator("scenario")
    def _valid_hazard(cls, v):
        v = v.lower()
        if v not in {"flood", "wildfire", "heat", "drought"}:
            raise ValueError("scenario must be flood | wildfire | heat | drought")
        return v


@protected.post("/risk/simulate")
async def simulate_event(req: SimulateRequest):
    """Scenario simulation used by the UI's Run Simulation button (CAT v0)."""
    from catmodel.simulate import simulate_event as _sim
    result = _sim(
        hazard=req.scenario, intensity=req.intensity, duration_days=req.duration_days,
        target_year=req.rcp_year, rcp=req.rcp_scenario, value_mm=req.value_usd_mm,
        composite_risk=req.composite_risk, asset_type=req.asset_type, seed=req.seed,
    )
    fields = getattr(req, "model_fields_set", None)
    if fields is None:
        fields = req.__fields_set__
    return {**result, "schema_version": "1.0", "data_class": "ILLUSTRATIVE", "calibrated": False,
            "default_inputs": {k: v for k, v in vars(req).items() if k not in fields and v is not None}}


protected.include_router(lab_api)
app.include_router(protected)


# ─── Entry point ──────────────────────────────────────────────────────────────

if __name__ == "__main__":
    uvicorn.run(
        "layer6.api:app",
        host    = API_HOST,
        port    = API_PORT,
        reload  = API_RELOAD,
        workers = API_WORKERS,
        log_level = "info",
    )
