"""Artificial feed data. Run with unittest or pytest, without network access."""
import asyncio
from datetime import datetime, timezone
import unittest

import httpx

from adapters import sachet as s

NOW = datetime(2026, 9, 1, 5, tzinfo=timezone.utc)
SENT = "2026-09-01T09:30:00+05:30"
LATER = "2026-09-01T10:00:00+05:30"
END = "2026-09-01T12:00:00+05:30"


def notice(name="1", kind="Alert", reference="", sent=SENT, end=END):
    info = f"""<info><language>hi-IN</language><event>वर्षा</event>
    <severity>Severe</severity><expires>{end}</expires>
    <area><geocode><valueName>LGD District Code</valueName><value>001, 2</value></geocode></area>
    <area><geocode><valueName>Postal code</valueName><value>3</value></geocode></area>
    </info>"""
    return f"""<alert xmlns="{s.NS[1:-1]}"><identifier>{name}</identifier><sender>issuer</sender>
      <sent>{sent}</sent><status>Actual</status><msgType>{kind}</msgType><scope>Public</scope>
      <references>{reference}</references>{"" if kind == "Cancel" else info}</alert>""".encode()


def listing(*links):
    items = "".join(f"<item><link>{link}</link></item>" for link in links)
    return f"<rss><channel>{items}</channel></rss>".encode()


def batch(*docs):
    return s.assemble([str(i) for i in range(len(docs))], 0, docs, NOW)


class FeedTest(unittest.TestCase):
    def test_strict_fixed_origin_and_deduplication(self):
        key = s.CAP + "123"
        self.assertEqual(s.links(listing(key, key, key+"?more", "http://example.org/", key+"/a")), (["123"], 3))
        for bad in [b"<html/>", b"<!DOCTYPE rss><rss/>", b"\x00", listing()]:
            with self.assertRaises(ValueError):
                s.links(bad)

    def test_public_lgd_only_with_explicit_gaps(self):
        report = batch(notice(), notice(), None, b"broken")
        self.assertEqual(report["unreadable"], 2)
        self.assertEqual(report["unmapped"], 1)
        self.assertEqual(len(report["records"]), 1)
        row = report["records"][0]
        self.assertEqual(row["districts"], ["1", "2"])
        self.assertEqual(row["expires"], "2026-09-01T06:30:00+00:00")
        self.assertEqual(row["event"], "वर्षा")
        self.assertEqual(row["language"], "hi-IN")
        self.assertEqual(report["refresh_by"], "2026-09-01T05:03:00+00:00")

    def test_expiry_testing_and_restricted_bulletins(self):
        old = notice(end="2026-09-01T05:00:00Z")
        self.assertEqual(batch(old, notice().replace(b"Actual", b"Test"),
                               notice().replace(b"Public", b"Private"))["records"], [])
        with self.assertRaises(ValueError):
            batch(notice(sent=END), notice(end="2026-09-01"), None)

    def test_cancel_and_expired_updates_do_not_reactivate_prior(self):
        for kind in ["Cancel", "Update"]:
            report = batch(notice("2", kind, "issuer,1,2026-09-01T04:00:00Z", LATER,
                                  "2026-09-01T05:00:00Z"), notice())
            self.assertEqual(report["superseded"], 1)
            self.assertEqual(report["records"], [])

    def test_update_exact_reference_only(self):
        ref = "issuer,1," + SENT
        self.assertEqual([r["identifier"] for r in batch(notice(), notice("2", "Update", ref, LATER))["records"]], ["2"])
        for invalid in ("other,1,"+SENT, "issuer,1,"+LATER, "invalid"):
            report = batch(notice(), notice("2", "Cancel", invalid, LATER))
            self.assertEqual(report["unreadable"], 1)
            self.assertEqual(report["records"][0]["identifier"], "1")
        with self.assertRaises(ValueError):
            batch(notice(), notice().replace(b"Severe", b"Minor"))

    def test_area_name_or_non_lgd_never_guessed(self):
        report = batch(notice().replace(b"LGD District Code", b"Census"))
        self.assertFalse(report["records"])
        self.assertEqual(report["unmapped"], 2)


class CachedFetchTest(unittest.IsolatedAsyncioTestCase):
    async def test_conditional_requests_no_redirect_no_stale_rescue(self):
        history = []
        feed = s.Feed()

        def reply(request):
            history.append((str(request.url), request.headers.get("if-none-match")))
            if len(history) <= 2:
                raw = listing(s.CAP+"1") if str(request.url) == s.RSS else notice()
                return httpx.Response(200, content=raw, headers={"etag": '"v1"'})
            if len(history) <= 4:
                return httpx.Response(304)
            return httpx.Response(302, headers={"Location": "https://example.org/"})

        async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as client:
            a = await feed.read(client)
            b = await feed.read(client)
            self.assertEqual(a["records"], b["records"])
            self.assertEqual(history[2:4], [(s.RSS, '"v1"'), (s.CAP+"1", '"v1"')])
            with self.assertRaises(ValueError):
                await feed.read(client)
            self.assertEqual(len(history), 5)

    async def test_bounded_parallelism_and_partial_failure(self):
        active = high = 0

        async def reply(request):
            nonlocal active, high
            if str(request.url) == s.RSS:
                return httpx.Response(200, content=listing(*(s.CAP+str(i) for i in range(30))))
            active += 1
            high = max(high, active)
            await asyncio.sleep(.001)
            active -= 1
            return httpx.Response(500) if str(request.url) == s.CAP+"1" else httpx.Response(200, content=notice())

        async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as client:
            result = await s.Feed().read(client)
            self.assertLessEqual(high, 4)
            self.assertEqual(result["unreadable"], 1)
            self.assertEqual(result["listed"], 30)
            self.assertEqual(result["attempted"], s.MAX_LINKS)

    async def test_http_boundaries(self):
        for status, raw in [(304,b""), (200,b"x"*(256*1024+1))]:
            transport = httpx.MockTransport(lambda _: httpx.Response(status, content=raw))
            async with httpx.AsyncClient(transport=transport) as client:
                with self.assertRaises(ValueError):
                    await s.Feed().get(client, "123")
