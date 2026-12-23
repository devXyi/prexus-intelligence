"""FIRMS request format and failure handling, CDS protocol, and /telemetry. No network."""
import asyncio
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

    fake_firms(monkeypatch, 200, f"{HEADER}\n{FIRE}\n")
    monkeypatch.setenv("ENGINE_SECRET", "s" * 40)
    monkeypatch.delenv("CDS_KEY", raising=False)

    async def no_weather(lat, lon):
        return {"status": "error", "error": "offline in tests"}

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
