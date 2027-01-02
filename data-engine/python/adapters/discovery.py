"""Metadata-only public search. No result URL is ever fetched by the engine."""
import asyncio
from datetime import datetime, timezone
import json
import logging
import re
import unicodedata
from urllib.parse import quote

import httpx
from pydantic import BaseModel, ConfigDict, Field, field_validator

ENDPOINTS = {
    "DataCite": "https://api.datacite.org/dois",
    "NASA Earthdata": "https://cmr.earthdata.nasa.gov/search/collections.json",
    "HDX": "https://data.humdata.org/api/3/action/package_search",
}
LIMIT = 8
# Keep the slower DOI search bounded independently of the other catalogues.
READ_SECONDS = {"DataCite": 12, "NASA Earthdata": 7, "HDX": 7}


class Search(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    query: str = Field(min_length=2, max_length=80)

    @field_validator("query")
    @classmethod
    def plain_text(cls, value):
        query = " ".join(unicodedata.normalize("NFC", value).split())
        if (len(query) < 2 or not any(c.isalpha() for c in query) or
                any(c != " " and unicodedata.category(c)[0] not in "LMN" for c in query)):
            raise ValueError("Use plain topic words only")
        return query


def _label(value):
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:200]


def _record(source, item):
    if source == "DataCite":
        doi = item["id"]
        if not re.fullmatch(r"10\.\d{4,9}/[A-Za-z0-9._;()/:+-]{1,160}", doi) or ".." in doi:
            return
        attr = item["attributes"]
        if attr["types"]["resourceTypeGeneral"] != "Dataset":
            return
        title = attr["titles"][0]["title"]
        publisher = attr.get("publisher")
        rights = attr.get("rightsList") or []
        labels = [_label(r.get("rightsIdentifier") or r.get("rights") or r.get("rightsUri")) for r in rights]
        licence = ", ".join(filter(None, labels))[:170]
        identifier = doi
        url = "https://commons.datacite.org/doi.org/" + quote(doi, safe="/")
    elif source == "NASA Earthdata":
        identifier = item["id"]
        if not re.fullmatch(r"C[0-9]{1,20}-[A-Za-z0-9_-]{1,80}", identifier):
            return
        title = item["title"]
        publisher = item.get("data_center")
        licence = ""
        url = "https://search.earthdata.nasa.gov/search?focus=" + identifier
    else:
        identifier = item["name"]
        if item.get("private") or not re.fullmatch(r"[A-Za-z0-9_-]{1,160}", identifier):
            return
        title = item["title"]
        publisher = (item.get("organization") or {}).get("title")
        licence = _label(item.get("license_title") or item.get("license_id"))
        url = "https://data.humdata.org/dataset/" + identifier
    if not _label(title):
        return
    return {"title": _label(title), "publisher": _label(publisher) or source,
            "catalogue": source, "identifier": identifier, "url": url, "reported_licence": licence or None}


def _parse(source, data):
    if source == "DataCite":
        rows = data["data"]
    elif source == "NASA Earthdata":
        rows = data["feed"]["entry"]
    else:
        if data.get("success") is not True:
            raise ValueError("Unavailable")
        rows = data["result"]["results"]
    if not isinstance(rows, list):
        raise ValueError("Expected records")
    out = {}
    for item in rows[:LIMIT]:
        try:
            record = _record(source, item)
        except (IndexError, KeyError, ValueError, TypeError, AttributeError):
            continue
        if record:
            out[record["identifier"]] = record
    if rows and not out:
        raise ValueError("No verifiable records")
    return list(out.values())


async def _read(client, source, query):
    params = {
        "NASA Earthdata": {"keyword": query, "page_size": LIMIT},
        "HDX": {"q": query, "rows": LIMIT},
        "DataCite": {
            "query": query, "resource-type-id": "dataset", "page[size]": LIMIT,
            "fields[dois]": "types,titles,publisher,rightsList", "disable-facets": "true",
        },
    }[source]
    payload = bytearray()
    timeout = httpx.Timeout(7, read=READ_SECONDS[source])
    async with client.stream("GET", ENDPOINTS[source], params=params, timeout=timeout) as response:
        response.raise_for_status()
        async for part in response.aiter_bytes(65536):
            if len(payload) + len(part) > 2 * 1024**2:
                raise ValueError("Large response")
            payload.extend(part)
    return _parse(source, json.loads(payload))


async def discover(request, transport=None):
    async def one(client, source):
        try:
            items = await asyncio.wait_for(_read(client, source, request.query), timeout=READ_SECONDS[source] + 2)
            return {"catalogue": source, "status": "available" if items else "empty", "records": items}
        except (ValueError, TypeError, KeyError, AttributeError, httpx.HTTPError, asyncio.TimeoutError) as exc:
            # Never log the HTTP exception itself. It includes the user's search terms.
            logging.getLogger(__name__).warning("Catalogue lookup failed for %s (%s, HTTP %s)", source,
                                               type(exc).__name__, getattr(getattr(exc, 'response', None), 'status_code', 'n/a'))
            return {"catalogue": source, "status": "unavailable", "records": []}

    async with httpx.AsyncClient(follow_redirects=False, timeout=7, transport=transport, trust_env=False,
                                 headers={"Accept":"application/json","User-Agent":"Meteorium/1.0 (+https://prexus.in)"}) as c:
        results = await asyncio.gather(*(one(c, s) for s in ENDPOINTS))
    return {"retrieved_at": datetime.now(timezone.utc).isoformat(), "results": results}
