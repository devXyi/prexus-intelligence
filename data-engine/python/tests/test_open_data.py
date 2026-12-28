"""Public IFS data delivery. Only the opt-in smoke test needs external data."""
import asyncio
import os
import time
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from adapters import open_meteo_data as om
from adapters.open_meteo import OpenMeteoAdapter
from core.observations import SOURCES, catalog, envelope, source_for


@pytest.fixture
def enabled(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("METEORIUM_OPEN_DATA", "1")
    monkeypatch.delenv("OPEN_METEO_API_KEY", raising=False)


@pytest.mark.skipif(os.getenv("METEORIUM_TEST_OPEN_DATA") != "1",
                    reason="requires public Open-Meteo data access")
def test_open_data_mumbai(enabled):
    records = om.fetch_point(19.076, 72.878)
    block = om.weather_block(records)
    assert block["status"] == "live", block["quality_flags"]
    assert block["grid"] == {"lat": 19.0, "lon": 73.0}
    assert set(block["etags"]) == set(om.FIELDS)


def test_customer_key_precedence_and_egress(enabled, monkeypatch):
    assert source_for("open_meteo") is om.OPEN_DATA
    spec = next(s for s in catalog() if s["id"] == "open_meteo")
    assert not spec["blocked_reason"] and "creativecommons.org" in spec["licence"]
    # The archives must never license a call to the free hosted API.
    assert SOURCES["open_meteo"].admission("open_meteo") == "commercial_key_required"
    monkeypatch.setenv("OPEN_METEO_API_KEY", "fixture")
    assert source_for("open_meteo") is SOURCES["open_meteo"]
    with pytest.raises(om.DataError):
        om.fetch_point(0, 0)
    monkeypatch.delenv("OPEN_METEO_API_KEY")
    monkeypatch.delenv("METEORIUM_OPEN_DATA")
    assert source_for("open_meteo").admission("open_meteo") == "commercial_key_required"


RUN = datetime(2026, 12, 28, 6, tzinfo=timezone.utc)
NOW = RUN + timedelta(hours=7, minutes=17)


def test_grid_and_window():
    assert om.grid_point(90, 180) == (720, 0)
    assert om.grid_point(-90, -180) == (0, 0)
    assert om.grid_point(0, 179.999) == (360, 0)
    with pytest.raises(om.DataError):
        om.grid_point(float("nan"), 0)
    t = int(RUN.timestamp())
    axis = [t + om.STEP * i for i in range(11)]
    assert om._samples(axis, list(range(11)), RUN, t + 2*om.STEP, "temperature_2m") == list(range(3, 11))
    with pytest.raises(om.DataError):
        om._samples(axis[1:], [0]*8 + [float("nan"), 1], RUN, t + 2*om.STEP, "precipitation")
    with pytest.raises(om.DataError):
        om._samples(axis[1:-1], [0]*9, RUN, t + 2*om.STEP, "precipitation")
    with pytest.raises(om.DataError):
        om._samples(axis[1:], [0]*9 + [-0.1], RUN, t + 2*om.STEP, "precipitation")


@pytest.mark.parametrize("fault", ["etag", "full", "range", None])
def test_only_verified_byte_ranges(fault):
    def respond(req):
        if req.method == "HEAD":
            return httpx.Response(200, headers={"ETag": "v1", "Content-Length": "50000"})
        assert req.headers["If-Match"] == "v1"
        assert req.headers["Range"] == "bytes=32768-49999"
        return httpx.Response(200 if fault == "full" else 206, content=b"x"*(50000-32768),
                              headers={"ETag": "v2" if fault == "etag" else "v1",
                                       "Content-Range": "invalid" if fault == "range" else "bytes 32768-49999/50000"})
    with httpx.Client(transport=httpx.MockTransport(respond)) as c:
        f = om.PublicFile(c, RUN, "precipitation", time.monotonic()+5)
        if fault:
            with pytest.raises(om.DataError):
                f.cat_file(f.path, 49990, 50000)
        else:
            assert f.cat_file(f.path, 49990, 50000) == b"x"*10
            assert f.cat_file(f.path, 49995, 50000) == b"x"*5
            with pytest.raises(om.DataError):
                f.cat_file(f.path, 0, 50001)


def test_unpublished_run_and_age():
    def respond(req):
        if "static" in req.url.path:
            return httpx.Response(200, json={"last_run_initialisation_time": int(RUN.timestamp())})
        if "0600Z" in req.url.path:
            return httpx.Response(404)
        return httpx.Response(200, json={"reference_time": "2026-12-28T00:00:00Z", "variables": list(om.FIELDS)})
    with httpx.Client(transport=httpx.MockTransport(respond)) as c:
        selected = om._select_run(c, NOW, time.monotonic()+5)
        assert selected[0] == RUN - timedelta(hours=6)
        with pytest.raises(om.StaleRun):
            om._select_run(c, RUN + timedelta(hours=18), time.monotonic()+5)


def test_partial_and_expired_evidence(enabled, monkeypatch):
    def series(client, run, variable, y, x, deadline):
        if variable == "wind_v_component_10m":
            raise OSError("upstream failed")
        skip = int(variable in ("precipitation", "wind_gusts_10m"))
        stamps = [int(run.timestamp()) + i*om.STEP for i in range(skip, 13)]
        values = [0.0] * len(stamps)
        if variable == "wind_gusts_10m":
            values[7] = float("nan")
        return stamps, values, "fixture"
    monkeypatch.setattr(om, "_select_run", lambda *args: (RUN, om.FIELDS, "https://example.invalid/run"))
    monkeypatch.setattr(om, "point_series", series)
    rows = om._read_point(None, 0, 0, NOW, time.monotonic()+1)
    monkeypatch.setattr(om, "fetch_point", lambda lat, lon: rows)
    block = om.weather_block(asyncio.run(OpenMeteoAdapter().fetch(0, 0)))
    assert block["status"] == "partial"
    assert {r["variable"]: r["value"] for r in block["readings"]} == {
        "temperature_2m_sample_peak_24h": 0.0, "precipitation_sum_24h": 0.0}
    assert set(block["quality_flags"]) == {"missing_wind_speed_ms", "missing_wind_gust_max_24h"}
    assert block["window_start"] == "2026-12-28T12:00:00+00:00"
    assert block["window_end"] == "2026-12-29T12:00:00+00:00"
    block["fetched_at"] = NOW.isoformat()
    proof = envelope(0, 0, {}, block, {}, NOW)["evidence"][1]
    assert proof["data_class"] == "FORECAST" and proof["dataset_version"] == RUN.isoformat()
    assert proof["normalized_sha256"]
    expired = RUN + timedelta(hours=18)
    block["fetched_at"] = expired.isoformat()
    assert envelope(0, 0, {}, block, {}, expired)["weather"]["status"] == "stale"


def test_observations_public_grid_route(enabled, monkeypatch):
    from fastapi.testclient import TestClient
    from layer6 import api

    now = datetime.now(timezone.utc)
    run = now.replace(hour=now.hour // 6 * 6, minute=0, second=0, microsecond=0)
    def series(client, selected, variable, y, x, deadline):
        assert (y, x) == (436, 1012) and selected == run
        skip = int(variable in ("precipitation", "wind_gusts_10m"))
        axis = [int(run.timestamp()) + i*om.STEP for i in range(skip, 16)]
        value = dict(zip(om.FIELDS, [27, 2, 3, -4, 8]))[variable]
        return axis, [value]*len(axis), "fixture"

    for key in ("NASA_FIRMS_KEY", "FIRMS_API_KEY", "CDS_KEY"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("ENGINE_SECRET", "s"*40)
    monkeypatch.setattr(om, "_select_run", lambda *args: (run, om.FIELDS, "https://example.invalid/run"))
    monkeypatch.setattr(om, "point_series", series)
    api._live_cache.clear()
    with TestClient(api.app) as client:
        body = {"lat": 19.076, "lon": 72.878}
        route = "/api/v1/observations"
        assert client.post(route, json=body).status_code == 401
        data = client.post(route, json=body, headers={"Authorization": "Bearer " + "s"*40}).json()
        weather = data["weather"]
        assert data["status"] == "partial" and weather["status"] == "live"
        assert {r["variable"]: r["value"] for r in weather["readings"]} == {
            "temperature_2m_sample_peak_24h": 27, "precipitation_sum_24h": 16,
            "wind_speed_ms": 5, "wind_gust_max_24h": 8}
        assert weather["channel"] == "open_data" and "ECMWF" in weather["attribution"]
        assert weather["licence"] == data["evidence"][1]["licence"]
        assert data["evidence"][1]["dataset_version"] == run.isoformat()
    api._live_cache.clear()
