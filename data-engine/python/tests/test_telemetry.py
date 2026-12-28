"""FIRMS request format and failure handling, CDS protocol, and /telemetry. No network."""
import asyncio
from datetime import datetime, timezone
import io
import json
import zipfile

import aiohttp
import httpx
import pytest

from adapters import era5_cds
from adapters.firms import FIRMSAdapter
from layer1.workers import WorkerRegistry

HEADER = ("latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,"
          "instrument,confidence,version,bright_ti5,frp,daynight")
FIRE = "19.10,72.90,330,0.4,0.4,2026-12-22,0730,N,VIIRS,n,2.0NRT,290,12.5,D"
FAR  = "19.90,73.75,330,0.4,0.4,2026-12-22,0730,N,VIIRS,h,2.0NRT,290,50,D"   # in no 100 km circle


class FakeResp:
    def __init__(self, status, text):
        self.status, self._text = status, text

    async def text(self):
        return self._text

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False


def fake_firms(monkeypatch, status, body):
    urls = []

    def get(self, url, *a, **k):
        urls.append(str(url))
        return FakeResp(status, body)

    monkeypatch.setattr(aiohttp.ClientSession, "get", get)
    monkeypatch.setenv("NASA_FIRMS_KEY", "k" * 32)
    return urls


def test_firms_url_is_key_source_area_days(monkeypatch):
    urls = fake_firms(monkeypatch, 200, f"{HEADER}\n{FIRE}\n{FAR}\n")
    found, status = asyncio.run(FIRMSAdapter().detections(19.07, 72.87))
    key, source, area, days = urls[0].split("/area/csv/")[1].split("/")
    west, south, east, north = map(float, area.split(","))
    assert (key, source, days) == ("k" * 32, "VIIRS_SNPP_NRT", "2")
    assert west < 72.87 < east and south < 19.07 < north
    assert set(status.values()) == {"ok"}
    assert {d["lat"] for d in found} == {19.10}          # the far fire is filtered out
    assert found[0]["confidence"] >= 0.75


def test_worker_really_calls_nasa(monkeypatch, tmp_path):
    urls = fake_firms(monkeypatch, 200, f"{HEADER}\n{FIRE}\n")
    worker = WorkerRegistry(lake=None).workers["firms"]
    records = asyncio.run(worker.fetch_features(19.07, 72.87))
    assert len(urls) == 3 and records[0].value > 0
    assert worker.health()["last_err"] is None


@pytest.mark.parametrize("status,body", [(200, "Invalid MAP_KEY."), (400, "Invalid MAP_KEY.")])
def test_bad_key_is_an_error_not_zero_fires(monkeypatch, status, body):
    fake_firms(monkeypatch, status, body)
    worker = WorkerRegistry(lake=None).workers["firms"]
    assert asyncio.run(worker.fetch_features(19.07, 72.87)) == []
    assert "Invalid MAP_KEY" in worker.health()["last_err"]
    assert "k" * 32 not in worker.health()["last_err"]


def cds_zip():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("a.csv", "valid_time,t2m,u10,v10,latitude,longitude\n"
                            "2026-12-15 00:00:00,293.15,3,4,19.0,72.75\n"
                            "2026-12-15 01:00:00,303.15,0,1,19.0,72.75\n")
        z.writestr("b.csv", "valid_time,tp,latitude,longitude\n"
                            "2026-12-15 00:00:00,0.001,19.0,72.75\n"
                            "2026-12-15 01:00:00,0.002,19.0,72.75\n")
    return buf.getvalue()


def cds_transport(seen, licence_ok=True):
    def handler(request):
        seen.append(request)
        path = request.url.path
        if path.endswith("/execution"):
            if not licence_ok:
                return httpx.Response(403, json={"title": "required licences not accepted"})
            return httpx.Response(201, json={"jobID": "j1", "status": "accepted"})
        if path.endswith("/jobs/j1"):
            return httpx.Response(200, json={"status": "successful"})
        if path.endswith("/jobs/j1/results"):
            return httpx.Response(200, json={"asset": {"value": {"href": "https://store.example/out.zip"}}})
        return httpx.Response(200, content=cds_zip())
    return httpx.MockTransport(handler)


def run_era5(service):
    async def go():
        assert service.status(19.07, 72.87)["status"] == "pending"
        await service.wait(19.07, 72.87, 5)
        return service.status(19.07, 72.87)
    return asyncio.run(go())


def test_era5_protocol_and_summary(monkeypatch):
    monkeypatch.setenv("CDS_KEY", "token-123")
    monkeypatch.setenv("CDS_URL", "https://cds.climate.copernicus.eu/api/v2")
    seen = []
    out = run_era5(era5_cds.ERA5Service(cds_transport(seen)))
    assert out["status"] == "live", out
    assert (out["temp_mean_c"], out["temp_max_c"], out["precip_total_mm"], out["wind_max_ms"]) == (25.0, 30.0, 3.0, 5.0)
    assert seen[0].url.path.startswith("/api/retrieve/v1/processes/")
    assert seen[0].headers["PRIVATE-TOKEN"] == "token-123"
    inputs = json.loads(seen[0].content)["inputs"]
    assert inputs["location"] == {"latitude": 19.0, "longitude": 72.75} and inputs["data_format"] == "csv"
    assert "PRIVATE-TOKEN" not in seen[-1].headers       # token never sent to the storage host


def test_era5_licence_and_config_errors(monkeypatch):
    monkeypatch.setenv("CDS_KEY", "token-123")
    out = run_era5(era5_cds.ERA5Service(cds_transport([], licence_ok=False)))
    assert out["status"] == "error" and "licence" in out["error"].lower()
    monkeypatch.setenv("CDS_KEY", "123:abc")
    assert "retired" in era5_cds.ERA5Service().status(0, 0)["error"]
    monkeypatch.delenv("CDS_KEY")
    assert era5_cds.ERA5Service().status(0, 0)["status"] == "not_configured"


def test_telemetry_endpoint(monkeypatch):
    from fastapi.testclient import TestClient
    from layer6 import api

    stamp = datetime.now(timezone.utc)
    live_row = FIRE.replace("2026-12-22,0730", stamp.strftime("%Y-%m-%d,%H%M"))
    fake_firms(monkeypatch, 200, f"{HEADER}\n{live_row}\n")
    monkeypatch.setenv("ENGINE_SECRET", "s" * 40)
    monkeypatch.delenv("CDS_KEY", raising=False)

    async def no_weather(lat, lon):
        return {"status": "error", "error": "offline in tests"}

    monkeypatch.setenv("OPEN_METEO_API_KEY", "fixture")
    monkeypatch.setattr(api, "_weather_block", no_weather)
    api._live_cache.clear()
    with TestClient(api.app) as client:
        body = {"lat": 19.07, "lon": 72.87}
        assert client.post("/telemetry", json=body).status_code == 401
        r = client.post("/telemetry", json=body, headers={"Authorization": "Bearer " + "s" * 40})
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["firms"]["status"] == "live" and data["firms"]["count"] == 3
        assert data["weather"]["status"] == "error"
        assert data["era5"]["status"] == "not_configured"


@pytest.mark.parametrize("bad", [
    FIRE.replace("12.5", "nan"), FIRE.replace("0730", "9900"),
    FIRE.replace("19.10", "-99"), FIRE.replace("2026-12-22", "invalid"),
])
def test_bad_observations_are_never_reported_as_zero(monkeypatch, bad):
    fake_firms(monkeypatch, 200, f"{HEADER}\n{bad}\n")
    with pytest.raises(RuntimeError, match="Invalid FIRMS observation"):
        asyncio.run(FIRMSAdapter().detections(19, 73))


def test_bounded_source_cache_and_isolation(monkeypatch):
    from layer6 import api

    async def run():
        api._live_cache.clear()
        monkeypatch.setattr(api, "_MAX_BLOCKS", 2)
        calls = []

        async def get(lat, lon):
            calls.append((lat, lon))
            await asyncio.sleep(0)
            return {"status": "live", "lat": lat}

        async def broken(lat, lon):
            raise ValueError("sensitive upstream detail")

        first, second, other, error = await asyncio.gather(
            api._cached_block("f", 1, 1, get),
            api._cached_block("f", 1, 1, get),
            api._cached_block("f", 1.0001, 1, get),
            api._cached_block("w", 1, 1, broken),
        )
        assert len(calls) == 2 and first == second and first["lat"] != other["lat"]
        assert error["status"] == "error" and "sensitive" not in error["error"]
        assert len(api._live_cache) <= 2 and not api._pending
        api._live_cache.clear()

    asyncio.run(run())


def test_weather_ignores_missing_values():
    from adapters.open_meteo import OpenMeteoAdapter
    adapter = OpenMeteoAdapter()
    data = {"daily": {"temperature_2m_min": [None], "temperature_2m_max": [39],
                      "precipitation_sum": [None] * 7},
            "hourly": {"temperature_2m": [36, None, 20], "wind_gusts_10m": [None]}}
    records = {r.variable: r for r in adapter._parse(19, 73, data)}
    assert set(records) == {"heat_stress_prob_7d", "temperature_2m_max"}
    assert records["temperature_2m_max"].value == 39
    assert "precipitation_sum" not in records and "temp_anomaly_c" not in records
    assert records["heat_stress_prob_7d"].value == 0.5


def test_era5_rejects_large_archives(monkeypatch):
    monkeypatch.setattr(era5_cds, "_MAX_UNPACKED", 10)
    with pytest.raises(era5_cds.CDSError, match="limit"):
        era5_cds.parse_payload(cds_zip())


def test_partial_source_coverage(monkeypatch):
    from layer6 import api
    from types import SimpleNamespace

    async def detections(lat, lon):
        return [], {"a": "ok", "b": "private provider detail"}, 100

    worker = SimpleNamespace(detections=detections)
    monkeypatch.setattr(api, "_workers", SimpleNamespace(workers={"firms": worker}))
    block = asyncio.run(api._fire_block(19, 73))
    assert block["status"] == "partial"
    assert block["instruments"]["b"] == "error"


def test_firms_legacy_only_after_explicit_key_rejection(monkeypatch, caplog):
    seen = []
    primary, legacy = "a" * 32, "b" * 32

    def get(self, url, **kwargs):
        seen.append(url)
        if primary in url:
            return FakeResp(200, "Invalid MAP_KEY.")
        return FakeResp(200, HEADER + "\n" + FIRE)

    monkeypatch.setenv("NASA_FIRMS_KEY", primary)
    monkeypatch.setenv("FIRMS_API_KEY", legacy)
    monkeypatch.setattr(aiohttp.ClientSession, "get", get)
    adapter = FIRMSAdapter()
    assert asyncio.run(adapter.detections(19, 73))[0]
    assert len(seen) == 6
    seen.clear()
    assert asyncio.run(adapter.detections(19, 73))[0]
    assert len(seen) == 3 and all(legacy in url for url in seen)
    assert primary not in caplog.text and legacy not in caplog.text


def test_firms_quota_does_not_use_second_key(monkeypatch, caplog):
    urls = fake_firms(monkeypatch, 429, "private details")
    monkeypatch.setenv("FIRMS_API_KEY", "z" * 32)
    with pytest.raises(RuntimeError, match="FIRMS HTTP 429"):
        asyncio.run(FIRMSAdapter().detections(19, 73))
    assert len(urls) == 3 and all("z" * 32 not in url for url in urls)
    assert "private details" not in caplog.text and "k" * 32 not in caplog.text


@pytest.mark.parametrize("status", [400, 401, 403, 429])
def test_weather_safe_errors_and_retry_budget(monkeypatch, caplog, status):
    from adapters.open_meteo import OpenMeteoAdapter
    calls = []

    def get(self, url, **kwargs):
        calls.append(url)
        return FakeResp(status, "private details")

    monkeypatch.setattr(aiohttp.ClientSession, "get", get)
    monkeypatch.setenv("OPEN_METEO_API_KEY", "private-details")
    adapter = OpenMeteoAdapter()
    assert asyncio.run(adapter.fetch(19, 73)) == []
    assert adapter.health_check().error == f"Forecast HTTP {status}"
    if status == 429:
        assert asyncio.run(adapter.fetch(20, 72)) == []
    assert calls == ["https://customer-api.open-meteo.com/v1/forecast"]
    assert "private details" not in caplog.text and "private-details" not in caplog.text


@pytest.mark.parametrize("body,result", [
    ('{"transaction_limit":5000,"current_transactions":0}', "quota available"),
    ('{"transaction_limit":5000,"current_transactions":5000}', "quota exhausted"),
    ("Invalid MAP_KEY.", "rejected"),
    ("private response", "unconfirmed"),
])
def test_status_diagnostic_once_per_worker(monkeypatch, caplog, body, result):
    checks = []
    key = "x" * 32
    def get(self, url, **kwargs):
        if "mapkey_status" in url:
            checks.append(url)
            assert kwargs["params"] == {"MAP_KEY": key}
            assert kwargs["allow_redirects"] is False
            return FakeResp(200, body)
        return FakeResp(200, "Invalid MAP_KEY.")
    monkeypatch.setenv("NASA_FIRMS_KEY", key)
    monkeypatch.delenv("FIRMS_API_KEY", raising=False)
    monkeypatch.setattr(aiohttp.ClientSession, "get", get)
    adapter = FIRMSAdapter()
    for _ in range(2):
        with pytest.raises(RuntimeError, match="Invalid MAP_KEY"):
            asyncio.run(adapter.detections(19, 73))
    assert len(checks) == 1 and result in caplog.text
    assert key not in caplog.text and "private response" not in caplog.text
