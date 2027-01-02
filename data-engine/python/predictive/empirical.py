"""Resample whole records with replacement, preserving the observed joint law.

The model is conditional on the supplied population. No meteorological calibration
or independence through time is inferred from a list of records.
"""
from __future__ import annotations

import hashlib
import json
import math
from typing import Annotated, Literal

import numpy as np
import scipy
from pydantic import BaseModel, ConfigDict, Field, model_validator
from scipy.special import betaincinv

VERSION = "joint-empirical-v1"
CHECKS = (10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000)
BATCH = 10_000
Scalar = Annotated[float, Field(ge=-1e15, le=1e15, allow_inf_nan=False)]
Count = Annotated[int, Field(ge=1, le=20_000_000, strict=True)]
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Metric(Strict):
    unit: str = Field(min_length=1, max_length=32, pattern=r"^[^<>\x00-\x1f]+$")
    reducer: Literal["sum", "max", "mean", "min"]
    comparison: Literal["gt", "lt"]
    threshold: Scalar


class Scenario(Strict):
    version: Literal["joint-empirical-v1"]
    manifest_sha256: Digest
    rows: Count
    # One point per distinct retained pair, with multiplicity.
    points: list[tuple[Scalar, Scalar | None, Count]] = Field(min_length=1, max_length=12000)
    primary: Metric
    secondary: Metric | None
    periods: int = Field(ge=1, le=31)
    budget: Literal[10000, 100000, 1000000]
    stopping: Literal["adaptive", "fixed"] = "adaptive"
    seed: int = Field(ge=0, le=2**32-1)

    @model_validator(mode="after")
    def population(self):
        if self.rows < 2 or sum(p[2] for p in self.points) != self.rows:
            raise ValueError("Check population size")
        if any((p[1] is None) != (self.secondary is None) for p in self.points):
            raise ValueError("Incomplete pairs")
        if len({(p[0], p[1]) for p in self.points}) != len(self.points):
            raise ValueError("Combine repeated observations into one weighted point")
        self.points.sort()
        return self


def digest(value):
    canonical = json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


def interval(hits, draws, looks):
    """Equal-tailed Clopper-Pearson at alpha / looks, including the two boundaries."""
    tail = .05 / (2 * looks)
    low = 0.0 if not hits else float(betaincinv(hits, draws-hits+1, tail))
    high = 1.0 if hits == draws else float(betaincinv(hits+1, draws-hits, 1-tail))
    return low, high


def _match(values, spec):
    return values > spec.threshold if spec.comparison == "gt" else values < spec.threshold


def _aggregate(values, spec):
    return getattr(np, spec.reducer)(values, axis=1)


def simulate(spec: Scenario, cancelled=lambda: False):
    """Budgeted i.i.d. empirical bootstrap. Store only one aggregate per path."""
    request = spec.model_dump(mode="json")
    # Existing adaptive receipts must replay with their original identifier.
    if spec.stopping == "adaptive":
        request.pop("stopping")
    snapshot = digest({k: request[k] for k in ("manifest_sha256", "rows", "points")})
    software = {"model": VERSION, "numpy": np.__version__, "scipy": scipy.__version__, "rng": "PCG64"}
    run_id = digest({"request": request, "software": software})
    generator = np.random.Generator(np.random.PCG64(spec.seed))
    x = np.array([p[0] for p in spec.points], dtype=np.float64)
    y = np.array([p[1] for p in spec.points], dtype=np.float64) if spec.secondary else None
    cdf = np.cumsum([p[2] for p in spec.points], dtype=np.int64)
    looks = [n for n in CHECKS if n <= spec.budget]
    results = np.empty(spec.budget, dtype=np.float64)
    hits, trace = 0, []
    for n in range(BATCH, spec.budget+1, BATCH):
        if cancelled():
            raise InterruptedError("Simulation cancelled")
        # A shared index keeps both fields from the same input record together.
        pos = generator.integers(0, spec.rows, size=(BATCH, spec.periods), dtype=np.int64)
        idx = np.searchsorted(cdf, pos, side="right")
        aggregate = _aggregate(x[idx], spec.primary)
        results[n-BATCH:n] = aggregate
        event = _match(aggregate, spec.primary)
        if spec.secondary:
            event &= _match(_aggregate(y[idx], spec.secondary), spec.secondary)
        hits += int(np.count_nonzero(event))
        if n not in looks:
            continue
        p = hits / n
        low, high = interval(hits, n, len(looks))
        radius = max(high-p, p-low)
        # If the interval reaches below 1%, also require 10% relative precision.
        rare_ok = low >= .01 or (low > 0 and radius <= .1 * low)
        # Separate simultaneous DKW rank bound for primary quantiles. It is
        # expressed in CDF units and independent of the metric's physical unit.
        rank_error = math.sqrt(math.log(2 * len(looks) / .05) / (2 * n))
        met = radius <= .003 and rare_ok and rank_error <= .01
        trace.append({"draws": n, "hits": hits, "probability": p, "bounds": [low, high]})
        # Retain simultaneous bounds at every checkpoint in either mode.
        if met and spec.stopping == "adaptive":
            break
    quantiles = np.quantile(results[:n], [.05, .5, .95], method="inverted_cdf")
    flags = ["uncalibrated", "independent_periods", "input_population_not_independently_verified"]
    if len(spec.points) == 1:
        flags.append("constant_population")
    if hits in (0, n):
        flags.append("one_sided_sample")
    if spec.rows < 30:
        flags.append("small_population")
    return {
        "schema_version": "1.0", "simulation_id": run_id,
        "status": "CONVERGED" if met else "PRECISION_TARGET_NOT_MET",
        "data_class": "MODELLED", "calibrated": False, "probability": p,
        "sampling": {
            "method": "iid_joint_empirical_bootstrap", "draws": n, "event_count": hits,
            "effective_sample_size": n, "mc_standard_error": math.sqrt(p*(1-p)/n),
            "mc_ci_95": [low, high], "max_error": radius, "target": .003,
            "relative_target_met": rare_ok, "confidence_method": "bonferroni_clopper_pearson",
            "looks": looks, "trace": trace, "budget": spec.budget, "stopping": spec.stopping,
        },
        "primary_quantiles": {"p05": float(quantiles[0]), "p50": float(quantiles[1]),
                              "p95": float(quantiles[2]), "rank_error_95": rank_error},
        "provenance": {"input_snapshot_id": snapshot, "client_manifest_sha256": spec.manifest_sha256,
                       "rows": spec.rows, "unique_pairs": len(x), "random_seed": spec.seed, **software},
        "warnings": flags, "historical_skill": None,
        "limitation": "Sampling bounds apply only to this resampling model. Unseen extremes, serial dependence and forecast error are outside these bounds.",
    }
