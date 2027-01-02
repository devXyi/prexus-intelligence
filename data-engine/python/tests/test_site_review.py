"""Synthetic provider records. No network or customer data."""
import unittest
from datetime import datetime, timedelta, timezone
from predictive.site_review import MODELS, ReviewRequest, digest, evaluate

T = datetime(2026, 7, 1, 6, tzinfo=timezone.utc)
NOW = T + timedelta(hours=1)
RULE = dict(lat=0., lon=179.99, metric="precipitation", threshold=5.)


def sample(dataset, values, start=T, **overrides):
    d = dict(schema_version="1.0", dataset=dataset, requested=dict(dataset=dataset, lat=0., lon=179.99),
             grid=dict(lat=0., lon=-180., dx=.25, dy=.25), data_class="FORECAST",
             units=dict(temperature_2m="°C", precipitation="mm"), cadence_hours=6,
             label=dataset, attribution="synthetic", source="test", licence="test", run_url="test",
             window_start=start.isoformat(), model_run=start.isoformat(),
             expires_at=(start+timedelta(minutes=70)).isoformat(),
             retrieved_at=(start+timedelta(minutes=59)).isoformat(), quality="partial" if None in values else "complete",
             rows=[dict(valid_at=(start+timedelta(hours=6*(i+1))).isoformat(),
                        temperature_2m=v, precipitation=v) for i,v in enumerate(values)])
    d.update(overrides)
    d["snapshot_sha256"] = digest(d)
    return d


class ReviewTests(unittest.TestCase):
    def setUp(self):
        self.req = ReviewRequest(**RULE)
        self.a, self.b = MODELS
        self.pair = {self.a: sample(self.a, [50, 0, 5, 5]), self.b: sample(self.b, [50, 1, 0, 7])}

    def test_rain_excludes_underway_and_checks_equality(self):
        r = evaluate(self.req, self.pair, NOW)
        self.assertEqual([w["status"] for w in r["windows"]], ["below", "disagree", "both_cross"])
        self.assertEqual(r["first_crossing"], (T+timedelta(hours=12)).isoformat())
        self.assertEqual(r["paired"], 3)
        self.assertEqual(r["windows"][0]["values"], [0, 1])
        self.assertAlmostEqual(r["sources"][0]["offset_km"], 1.112, places=3)
        self.assertNotIn("probability", r)
        checksum = r.pop("report_sha256")
        self.assertEqual(checksum, digest(r))

    def test_temperature(self):
        rule = ReviewRequest(**{**RULE, "metric":"temperature_2m", "threshold":0})
        r = evaluate(rule, self.pair, NOW)
        self.assertEqual(r["paired"], 4)
        self.assertEqual(r["first_crossing"], (T+timedelta(hours=6)).isoformat())

    def test_gaps_never_clear(self):
        self.pair[self.b] = "busy"
        self.pair[self.a] = sample(self.a, [1,None,2,6])
        r = evaluate(self.req, self.pair, NOW)
        self.assertEqual(r["coverage"], "partial")
        self.assertEqual([w["status"] for w in r["windows"]], ["missing","incomplete","single_crossing"])
        self.assertEqual(r["sources"][1]["status"], "busy")
        self.assertIsNone(evaluate(self.req, {self.a:sample(self.a,[1,None,None,None])}, NOW))

    def test_freshness(self):
        self.assertIsNone(evaluate(self.req, self.pair, NOW+timedelta(minutes=10)))
        self.assertIsNone(evaluate(self.req, self.pair, NOW+timedelta(hours=6)))
        self.pair[self.b] = sample(self.b, [1,0,3,8], T-timedelta(hours=6))
        self.assertEqual(evaluate(self.req,self.pair,NOW)["coverage"], "partial")

    def test_invalid_inputs(self):
        self.pair[self.a]["rows"][1]["precipitation"] = 999
        self.assertEqual(evaluate(self.req, self.pair, NOW)["paired"], 0)
        for changes in (dict(cadence_hours=1),dict(requested=dict(lat=1,lon=179.99,dataset=self.a)),
                        dict(units={"precipitation":"inch"}), dict(quality="stale"),
                        dict(grid=dict(lat=1.,lon=-180.,dx=.25,dy=.25))):
            self.assertIsNone(evaluate(self.req,{self.a:sample(self.a,[0]*4,**changes)},NOW))
        for bad in (-1,False,"5"):
            self.assertIsNone(evaluate(self.req,{self.a:sample(self.a,[0,0,bad,1])},NOW))
        d = sample(self.a,[0]*4)
        d.pop("snapshot_sha256")
        d["rows"].reverse()
        d["snapshot_sha256"] = digest(d)
        self.assertIsNone(evaluate(self.req,{self.a:d},NOW))

    def test_strict_rule(self):
        for update in (dict(lon=181),dict(lat=False),dict(lat=float("nan")),dict(metric="unknown"),
                       dict(threshold=0),dict(threshold="1"),dict(threshold=float("inf")),dict(name="personal")):
            with self.assertRaises(ValueError):
                ReviewRequest(**{**RULE,**update})
