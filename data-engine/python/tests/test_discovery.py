import asyncio
import os
import warnings
import httpx
import pytest
from adapters.discovery import Search, discover


@pytest.mark.skipif(os.getenv("GITHUB_ACTIONS") != "true",
                    reason="external metadata check")
def test_public_catalogues():
    results = asyncio.run(discover(Search(query="rainfall")))["results"]
    for item in results:
        warnings.warn(f"Source check {item['catalogue']} {item['status']} {len(item['records'])}")
    assert all(item["records"] for item in results)


@pytest.mark.parametrize("term", ["", "42", "a", "  ", "https://example.org", "q=facets", "A"*81])
def test_topic_is_plain_text(term):
    with pytest.raises(ValueError):
        Search(query=term)


def test_only_metadata_no_result_fetch_or_redirect():
    queried = []
    def handle(req):
        queried.append(req.url.host)
        assert not req.headers.get("authorization") and req.method == "GET"
        if req.url.host == "api.datacite.org":
            assert req.url.params["resource-type-id"] == "dataset"
            item = {"id":"10.5555/records", "attributes":{
                "types":{"resourceTypeGeneral":"Dataset"}, "titles":[{"title":"Rainfall"}],
                "rightsList":[{"rightsIdentifier":"cc-by-4.0"}], "url":"https://example.invalid"}}
            return httpx.Response(200,json={"data":[item, item, {"id":"bad"}]})
        if req.url.host == "data.humdata.org":
            return httpx.Response(302, headers={"Location":"https://example.invalid"})
        return httpx.Response(200, json={"feed":{"entry":[]}})

    results = asyncio.run(discover(Search(query="India rainfall"),httpx.MockTransport(handle)))["results"]
    assert len(queried) == 3
    assert [r["status"] for r in results] == ["available", "empty", "unavailable"]
    assert len(results[0]["records"]) == 1
    item = results[0]["records"][0]
    assert item["reported_licence"] == "cc-by-4.0" and item["url"].startswith("https://commons.datacite.org/")


def test_protected_discovery_endpoint(monkeypatch):
    from fastapi.testclient import TestClient
    from layer6.api import app
    from adapters import discovery
    async def fake(q):
        assert q.query == "वर्षा"
        return {"results":[]}
    monkeypatch.setattr(discovery, "discover", fake)
    monkeypatch.setenv("ENGINE_SECRET","S"*40)
    monkeypatch.setenv("METEORIUM_OPEN_DATA","1")
    headers = {"Authorization":"Bearer " + "S"*40}
    url = "/api/v1/lab/discover"
    with TestClient(app) as c:
        assert c.post(url,json={}).status_code == 401
        assert c.post(url,json={"query":"rain","rows":[]},headers=headers).status_code == 422
        assert c.post(url,json={"query":"वर्षा"},headers=headers).status_code == 200
        monkeypatch.delenv("METEORIUM_OPEN_DATA")
        assert c.post(url,json={"query":"rain"},headers=headers).status_code == 403
