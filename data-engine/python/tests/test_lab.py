"""No network access needed. All fixtures are explicitly synthetic."""
import json
from datetime import date, datetime, timezone

from fastapi.testclient import TestClient
import httpx
import pytest

from adapters import public_series as sources
from layer6 import lab
from layer6.api import app
from predictive.empirical import Scenario, VERSION, interval, simulate


def example():
    return {"version": VERSION, "rows": 100, "manifest_sha256": "a"*64, "periods": 1,
            "primary": {"reducer": "max", "comparison": "gt", "threshold": 0.5, "unit": "mm"},
            "secondary": None, "points": [[0, None, 50], [1, None, 50]], "seed": 92841, "budget": 100000}


def model(d):
    return Scenario.model_validate_json(json.dumps(d))


def test_adaptive_precision_seed_and_multiplicity():
    d = example()
    out = simulate(model(d))
    assert out["status"] == "PRECISION_TARGET_NOT_MET"
    assert out["sampling"]["draws"] == 100000 and not out["calibrated"]
    assert abs(out["probability"] - .5) < .01
    d["points"].reverse()
    assert simulate(model(d)) == out
    d["budget"] = 1_000_000
    precise = simulate(model(d))
    assert precise["status"] == "CONVERGED"
    assert precise["sampling"]["max_error"] <= .003
    assert precise["sampling"]["trace"][3]["hits"] == out["sampling"]["event_count"]
    assert precise["provenance"]["input_snapshot_id"] == out["provenance"]["input_snapshot_id"]
    assert precise["simulation_id"] != out["simulation_id"]
    d.update(periods=2, points=[[0,None,90],[1,None,10]], budget=100000)
    assert abs(simulate(model(d))["probability"] - .19) < .01
    with pytest.raises(InterruptedError):
        simulate(model(d), lambda: True)


def test_exact_million_keeps_going_after_precision_target():
    d = dict(example(), budget=1_000_000)
    adaptive = simulate(model(d))
    assert adaptive["sampling"]["draws"] < d["budget"]
    assert simulate(model(dict(d, stopping="adaptive"))) == adaptive
    fixed = simulate(model(dict(d, stopping="fixed")))
    s = fixed["sampling"]
    assert s["stopping"] == "fixed"
    assert s["draws"] == s["budget"] == s["trace"][-1]["draws"] == 1_000_000
    assert s["trace"][:len(adaptive["sampling"]["trace"])] == adaptive["sampling"]["trace"]
    assert s["event_count"] == s["trace"][-1]["hits"]
    assert fixed["probability"] == s["event_count"] / 1_000_000
    assert fixed["simulation_id"] != adaptive["simulation_id"]
    assert fixed == simulate(model(dict(d, stopping="fixed")))
    assert fixed["provenance"]["input_snapshot_id"] == adaptive["provenance"]["input_snapshot_id"]
    calls = iter(range(1, 101))
    with pytest.raises(InterruptedError):
        simulate(model(dict(d, stopping="fixed")), lambda: next(calls) == 95)
    with pytest.raises(ValueError):
        model(dict(d, stopping="auto"))


def test_dependence_and_tail():
    d = example()
    d.update(secondary=d["primary"], points=[[0,1,50],[1,0,50]],budget=10000)
    r = simulate(model(d))
    assert r["probability"] == 0
    assert r["sampling"]["mc_ci_95"][1] > 0 and r["status"] == "PRECISION_TARGET_NOT_MET"
    assert interval(0, 100, 4)[0] == 0 and interval(100, 100, 4)[1] == 1
    assert interval(50, 100, 4)[1] > interval(50, 100, 1)[1]
    d["points"] = [[1,1,50],[0,0,50]]
    assert .48 < simulate(model(d))["probability"] < .52


@pytest.mark.parametrize("change", [
    {"rows": 0}, {"rows": 99}, {"points":[[0,None,50],[0,None,50]]},
    {"points":[[0,1,100]]}, {"points":[[float("nan"),None,100]]},
    {"points":[[True,None,100]]}, {"periods": 32}, {"budget": 10_000_000}, {"seed": -1},
    {"url":"https://example.invalid"}, {"manifest_sha256":"missing"}])
def test_validation(change):
    with pytest.raises(ValueError):
        model({**example(), **change})


def test_power_missing_units_and_zero():
    req = sources.SeriesRequest(dataset="power",lat=0,lon=0,start=date(2024,1,1),end=date(2024,1,2))
    units = {k: {"units":unit} for k,unit in sources.POWER_UNITS.items()}
    def power(request):
        assert request.url.host == "power.larc.nasa.gov"
        return httpx.Response(200, json={
            "header":{"api":{"version":"test"},"time_standard":"UTC","start":"20240101","end":"20240102","fill_value":-999},
            "parameters":units,
            "properties":{"parameter":{k:{"20240101":0, "20240102":-999} for k in units}}})
    with httpx.Client(transport=httpx.MockTransport(power)) as c:
        rows = sources._power(c,req,float("inf"))["rows"]
        assert rows[0]["PRECTOTCORR"] == 0 and rows[1]["PRECTOTCORR"] is None
        units["RH2M"]["units"]="kg"
        with pytest.raises(sources.DataError):
            sources._power(c,req,float("inf"))


def test_public_admission_and_time_bounds(monkeypatch):
    monkeypatch.delenv("METEORIUM_OPEN_DATA", raising=False)
    assert not any(x["enabled"] for x in sources.catalogue()["sources"])
    req = sources.SeriesRequest(dataset="ecmwf_ifs025",lat=19,lon=73)
    with pytest.raises(PermissionError):
        sources.fetch_series(req)
    monkeypatch.setattr(sources,"_metadata",lambda *a:{"last_run_initialisation_time":0})
    with pytest.raises(sources.StaleRun):
        sources._forecast(None,req,datetime.now(timezone.utc),10)
    for d in [{"dataset":"unregistered"},{"dataset":"power"},{"dataset":"power","start":"2020-01-01","end":"2026-01-01"}]:
        with pytest.raises(ValueError):
            sources.SeriesRequest.model_validate_json(json.dumps({**d,"lat":0,"lon":0}))


def test_authenticated_lab_does_not_echo_payloads(monkeypatch):
    monkeypatch.setenv("ENGINE_SECRET", "s"*40)
    monkeypatch.setenv("METEORIUM_OPEN_DATA", "1")
    auth = {"Authorization": "Bearer "+"s"*40}
    lab._series.clear()
    with TestClient(app) as c:
        path = "/api/v1/lab/"
        assert c.get(path+"sources").status_code==401
        assert c.post(path+"runs",json=example()).status_code==401
        assert len(c.get(path+"sources", headers=auth).json()["sources"]) >= 13
        assert c.post(path+"runs",json=example(), headers=auth).json()["sampling"]["draws"] == 100000
        r = c.post(path+"runs",json={"sensitive":"private test"},headers=auth)
        assert r.status_code==422 and "private test" not in r.text
        calls = []
        def fixture(req):
            calls.append(req)
            return {"quality":"complete"}
        monkeypatch.setattr(sources, "fetch_series", fixture)
        point = {"dataset":"power","lat":0,"lon":0,"start":"2024-01-01","end":"2024-01-02"}
        for _ in range(2):
            assert c.post(path+"series",json=point,headers=auth).status_code == 200
        monkeypatch.delenv("METEORIUM_OPEN_DATA")
        assert c.post(path+"series",json=point,headers=auth).status_code == 403
        assert len(calls)==1
    lab._series.clear()


def test_review_auth_point_only_and_separate_rules(monkeypatch):
    from datetime import timedelta
    from predictive.site_review import digest, MODELS

    monkeypatch.setenv("ENGINE_SECRET", "s"*40)
    monkeypatch.setenv("METEORIUM_OPEN_DATA", "1")
    auth = {"Authorization":"Bearer "+"s"*40}
    lab._series.clear()
    calls = []

    def fake(req):
        assert not hasattr(req, "threshold")
        calls.append(req.dataset)
        now = datetime.now(timezone.utc)
        start = now.replace(hour=now.hour//6*6, minute=0, second=0, microsecond=0)
        out = dict(schema_version="1.0", dataset=req.dataset, label=req.dataset, data_class="FORECAST",
                   quality="complete", requested=req.model_dump(), units={"precipitation":"mm"},
                   grid={"lat":0., "lon":0., "dx":.25, "dy":.25}, cadence_hours=6,
                   window_start=start.isoformat(), model_run=start.isoformat(), retrieved_at=now.isoformat(),
                   expires_at=(now+timedelta(minutes=10)).isoformat(), source="test", licence="test",
                   run_url="test", attribution="test",
                   rows=[{"valid_at":(start+timedelta(hours=i*6)).isoformat(), "precipitation":i}
                         for i in range(1,5)])
        out["snapshot_sha256"] = digest(out)
        return out

    monkeypatch.setattr(sources, "fetch_series", fake)
    url = "/api/v1/lab/review"
    q = {"lat":0., "lon":0., "metric":"precipitation", "threshold":3}
    with TestClient(app) as c:
        assert c.post(url, json=q).status_code == 401
        assert c.post(url, json=dict(q, client="private"), headers=auth).status_code == 422
        assert not calls
        assert c.post(url, json=q, headers=auth).json()["paired"] == 3
        assert c.post(url, json=dict(q, threshold=6), headers=auth).json()["first_crossing"] is None
        assert sorted(calls) == sorted(MODELS)
        monkeypatch.delenv("METEORIUM_OPEN_DATA")
        assert c.post(url, json=q, headers=auth).status_code == 403
    lab._series.clear()


def test_sachet_permission_and_failure(monkeypatch):
    monkeypatch.setenv("ENGINE_SECRET", "s"*40)
    monkeypatch.delenv("METEORIUM_OPEN_DATA", raising=False)
    auth = {"Authorization": "Bearer "+"s"*40}
    url = "/api/v1/lab/sachet"

    async def offline():
        raise ValueError("no access")

    monkeypatch.setattr(lab.sachet.feed, "current", offline)
    with TestClient(app) as c:
        assert c.get(url).status_code == 401
        assert c.get(url, headers=auth).status_code == 403
        monkeypatch.setenv("METEORIUM_OPEN_DATA", "1")
        assert c.get(url, headers=auth).status_code == 424
