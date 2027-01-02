"""Offline contract tests. Set METEORIUM_TEST_DISCOVERY=1 to also require live results."""
import asyncio
import os
import warnings

import httpx
import pytest

from adapters.discovery import Search, discover


@pytest.mark.skipif(os.getenv("METEORIUM_TEST_DISCOVERY") != "1",
                    reason="set METEORIUM_TEST_DISCOVERY=1 to check live catalogues")
def test_public_catalogues():
    results = asyncio.run(discover(Search(query="rainfall")))["results"]
    for item in results:
        warnings.warn(f"Source check {item['catalogue']} {item['status']} {len(item['records'])}")
    assert len(results) == 3
    assert all(item["status"] == "available" and item["records"] for item in results)


@pytest.mark.parametrize("timeouts", [
    (), ("DataCite",), ("NASA Earthdata",), ("HDX",), ("DataCite", "NASA Earthdata", "HDX"),
])
def test_catalogue_timeout_preserves_other_results(timeouts):
    # Exercise all three response formats without depending on provider uptime.
    providers = {
        "api.datacite.org": ("DataCite", "10.5555/rain", {"data": [{
            "id": "10.5555/rain", "attributes": {
                "types": {"resourceTypeGeneral": "Dataset"},
                "titles": [{"title": "Gauge rainfall"}],
            },
        }]}),
        "cmr.earthdata.nasa.gov": ("NASA Earthdata", "C123-TEST", {"feed": {
            "entry": [{"id": "C123-TEST", "title": "Satellite rainfall"}],
        }}),
        "data.humdata.org": ("HDX", "rain-by-district", {"success": True, "result": {
            "results": [{"name": "rain-by-district", "title": "District rainfall"}],
        }}),
    }

    def handle(request):
        source, _, payload = providers[request.url.host]
        if source in timeouts:
            raise httpx.ReadTimeout("Catalogue timed out", request=request)
        return httpx.Response(200, json=payload)

    response = asyncio.run(discover(Search(query="rainfall"), httpx.MockTransport(handle)))
    results = {item["catalogue"]: item for item in response["results"]}
    assert len(response["results"]) == len(results) == len(providers)
    for source, identifier, _ in providers.values():
        item = results[source]
        if source in timeouts:
            assert item["status"] == "unavailable"
            assert item["records"] == []
        else:
            assert item["status"] == "available"
            assert [record["identifier"] for record in item["records"]] == [identifier]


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
            assert req.url.params["query"] == "India rainfall"
            assert set(req.url.params["fields[dois]"].split(",")) == {
                "types", "titles", "publisher", "rightsList",
            }
            assert req.url.params["disable-facets"] == "true"
            assert req.url.params["page[size]"] == "8"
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
