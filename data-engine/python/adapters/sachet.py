"""Bounded public NDMA Sachet snapshot. Never accept locations, user URLs or files."""
import asyncio
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
import hashlib
import re
import time
import xml.etree.ElementTree as ET

import httpx

ROOT = "https://sachet.ndma.gov.in/cap_public_website/"
RSS = ROOT + "rss/rss_india.xml"
CAP = ROOT + "FetchXMLFile?identifier="
NS = "{urn:oasis:names:tc:emergency:cap:1.2}"
MAX_LINKS = 24
TTL = 180
UTC = timezone.utc


def xml(raw):
    # Only plain UTF-8. No DTD, entity declarations, resource loading or XInclude.
    data = raw.decode("utf-8-sig")
    if "\x00" in data or re.search(r"<!\s*(DOCTYPE|ENTITY)", data, re.I):
        raise ValueError("unsupported XML")
    root = ET.fromstring(data)
    if sum(1 for _ in root.iter()) > 15000:
        raise ValueError("excessive XML")
    return root


def links(raw):
    channel = xml(raw).find("channel")
    if channel is None:
        raise ValueError("missing RSS channel")
    ids, bad = {}, 0
    items = channel.findall("item")
    for item in items:
        url = (item.findtext("link") or "").strip()
        if not re.fullmatch(re.escape(CAP) + r"[0-9]{1,40}", url):
            bad += 1
            continue
        ids[url[len(CAP):]] = None
    if not ids:
        raise ValueError("no readable bulletin links")
    return list(ids), bad


def field(node, key, size=192, default=None):
    entries = node.findall(NS + key)
    if not entries and default is not None:
        return default
    if len(entries) != 1 or len(entries[0]):
        raise ValueError("missing or ambiguous CAP field")
    value = " ".join((entries[0].text or "").split())
    if not value or len(value) > size or re.search(r"[\u202a-\u202e\u2066-\u2069]", value):
        raise ValueError("unsupported CAP field")
    return value


def timestamp(value):
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)", value):
        raise ValueError("expected offset time")
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(UTC)


def coverage(info):
    districts = set()
    gaps = 0
    areas = info.findall(NS + "area")
    for area in areas:
        mapped = set()
        for code in area.findall(NS + "geocode"):
            key = re.sub(r"[\s_-]", "", field(code, "valueName")).lower()
            if key not in {"lgddistrictcode", "districtlgdcode", "lgddistrict", "districtcodelgd"}:
                continue
            val = field(code, "value", 4096)
            codes = [x.strip() for x in val.split(",")]
            if not all(re.fullmatch("[0-9]{1,6}", c) and int(c) for c in codes):
                gaps += 1
                continue
            mapped.update(str(int(c)) for c in codes)
        if not mapped:
            gaps += 1
        districts.update(mapped)
    if len(districts) > 1000:
        raise ValueError("too many district codes")
    return sorted(districts), gaps if areas else 1


def bulletin(raw, link_id, now):
    doc = xml(raw)
    if doc.tag != NS + "alert":
        raise ValueError("expected CAP 1.2")
    if field(doc, "status") != "Actual" or field(doc, "scope") != "Public":
        return None
    kind = field(doc, "msgType")
    if kind not in ("Alert", "Update", "Cancel"):
        return None
    sender, ident = field(doc, "sender"), field(doc, "identifier")
    sent = timestamp(field(doc, "sent"))
    if sent > now or re.search(r"[,\s]", sender + ident):
        raise ValueError("unusable CAP identity")
    refs = set()
    if kind != "Alert":
        for ref in field(doc, "references", 8192).split():
            origin, prior, when = ref.split(",")
            date = timestamp(when)
            if origin != sender or not prior or date >= sent:
                raise ValueError("unsupported cross-issuer or non-prior reference")
            refs.add((origin, prior, date))
    key = (sender, ident, sent)
    common = dict(identifier=ident, sender=sender, sent=sent.isoformat(), link_id=link_id,
                  kind=kind, sha256=hashlib.sha256(raw).hexdigest())
    records = []
    gaps = 0
    if kind != "Cancel":
        infos = doc.findall(NS + "info")
        if not 1 <= len(infos) <= 12:
            raise ValueError("unsupported CAP content")
        for info in infos:
            effective = timestamp(field(info, "effective", default=sent.isoformat()))
            expires = timestamp(field(info, "expires"))
            if expires <= effective or expires <= sent:
                raise ValueError("invalid interval")
            if expires <= now:
                continue
            districts, missing = coverage(info)
            gaps += missing
            if not districts:
                continue
            event = field(info, "event", 240)
            severity = field(info, "severity")
            if severity not in ("Extreme", "Severe", "Moderate", "Minor", "Unknown"):
                raise ValueError("unexpected severity")
            records.append(dict(**common, event=event, severity=severity,
                                language=field(info, "language", 32, "en-US"),
                                effective=effective.isoformat(), expires=expires.isoformat(),
                                districts=districts))
    return key, refs, records, gaps


def assemble(ids, invalid, documents, checked):
    # Resolve references across the batch before selecting current notices,
    # including expired replacements. An unreadable update creates a visible gap.
    found, failures, ignored = {}, 0, 0
    conflicts = set()
    for key, raw in zip(ids, documents, strict=True):
        try:
            if raw is None:
                raise ValueError("no document")
            parsed = bulletin(raw, key, checked)
        except (ValueError, ET.ParseError, OverflowError):
            failures += 1
            continue
        if parsed is None:
            ignored += 1
            continue
        identity, refs, records, missing = parsed
        digest = hashlib.sha256(raw).digest()
        if identity in found and found[identity][0] != digest:
            conflicts.add(identity)
        found[identity] = digest, refs, records, missing
    superseded = set()
    for identity, (_, refs, _, _) in found.items():
        if identity not in conflicts:
            superseded.update(refs)
    rows, unmapped = [], 0
    for identity, (_, _, records, gaps) in found.items():
        if identity in superseded or identity in conflicts:
            continue
        rows.extend(records)
        unmapped += gaps
    if not (found.keys() - conflicts) and (failures or conflicts or not ignored):
        raise ValueError("no readable messages")
    return dict(version="sachet-district-v1", source=RSS, checked_at=checked.isoformat(),
                refresh_by=(checked + timedelta(seconds=TTL)).isoformat(), records=rows,
                listed=len(ids)+invalid, attempted=len(documents), invalid_links=invalid,
                unreadable=failures+len(conflicts), ignored=ignored, unmapped=unmapped,
                superseded=len(superseded.intersection(found)))


class Feed:
    """One shared refresh per process. Cache public bytes and validators only."""

    def __init__(self):
        self.cache = OrderedDict()
        self.lock = asyncio.Lock()
        self.snapshot = None
        self.retry_at = 0

    async def get(self, client, key):
        url = RSS if key == "rss" else CAP + key
        old = self.cache.get(key)
        headers = {"If-None-Match": old[0]} if old else {}
        async with client.stream("GET", url, headers=headers) as res:
            if res.status_code == 304 and old:
                self.cache.move_to_end(key)
                return old[1]
            if res.status_code != 200:
                raise ValueError("unavailable resource")
            limit = 1024*1024 if key == "rss" else 256*1024
            buf = bytearray()
            async for chunk in res.aiter_bytes():
                if len(buf)+len(chunk) > limit:
                    raise ValueError("oversized resource")
                buf.extend(chunk)
            etag = res.headers.get("etag")
            self.cache.pop(key, None)
            if etag:
                self.cache[key] = etag, bytes(buf)
                if len(self.cache) > 96:
                    self.cache.popitem(last=False)
            return bytes(buf)

    async def read(self, client):
        listed, invalid = links(await self.get(client, "rss"))
        queue = asyncio.Semaphore(4)

        async def obtain(key):
            async with queue:
                try:
                    return await asyncio.wait_for(self.get(client, key), 2.5)
                except (httpx.HTTPError, ValueError, TimeoutError):
                    return None

        ids = listed[:MAX_LINKS]
        tasks = [asyncio.create_task(obtain(key)) for key in ids]
        try:
            await asyncio.wait(tasks, timeout=7)
            documents = [job.result() if job.done() else None for job in tasks]
        finally:
            for job in tasks:
                job.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
        result = assemble(ids, invalid, documents, datetime.now(UTC))
        result["listed"] = len(listed)+invalid
        return result

    async def current(self):
        async with self.lock:
            if time.monotonic() < self.retry_at:
                if self.snapshot is None:
                    raise ValueError("feed unavailable")
                return self.snapshot
            self.snapshot = None
            self.retry_at = time.monotonic()+60
            async with httpx.AsyncClient(timeout=3, follow_redirects=False, trust_env=False,
                                         headers={"Accept-Encoding": "identity"}) as client:
                self.snapshot = await asyncio.wait_for(self.read(client), 11)
            self.retry_at = time.monotonic()+TTL
            return self.snapshot


feed = Feed()
