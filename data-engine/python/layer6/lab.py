"""Authenticated data lab routes. The Go proxy applies per-account admission."""
import asyncio
import logging
import time
import threading
from datetime import datetime
from collections import OrderedDict

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from adapters import discovery
from adapters import public_series as public
from predictive.empirical import Scenario, simulate

api = APIRouter(prefix="/api/v1/lab")
log = logging.getLogger("meteorium.lab")
jobs = threading.BoundedSemaphore(2)
readers = threading.BoundedSemaphore(2)
# Only public time series are eligible. Client populations never enter this cache.
_series = OrderedDict()


def failure(code, message):
    return JSONResponse({"status": "unavailable", "error": message}, status_code=code)


def bounded(slot, fn, *args):
    if not slot.acquire(blocking=False):
        return failure(429, "Engine busy. Retry shortly.")
    try:
        return fn(*args)
    finally:
        slot.release()


@api.get("/sources")
async def sources():
    return public.catalogue()


_search_slots = asyncio.Semaphore(2)


@api.post("/discover")
async def discover(request: Request):
    if not public.enabled():
        return failure(403, "Public data access is disabled.")
    raw = await request.body()
    if len(raw) > 1024:
        return failure(413, "Only send a short topic.")
    try:
        topic = discovery.Search.model_validate_json(raw)
    except ValidationError:
        return failure(422, "Use 2 to 80 characters with letters, spaces and numbers only.")
    if _search_slots.locked():
        return failure(429, "Catalogue busy. Please retry.")
    async with _search_slots:
        return await discovery.discover(topic)


@api.post("/series")
async def series(request: Request):
    if not public.enabled():
        return failure(403, "Public data access is disabled.")
    raw = await request.body()
    if len(raw) > 1024:
        return failure(413, "Send a single point and date range.")
    try:
        req = public.SeriesRequest.model_validate_json(raw)
    except ValidationError:
        return failure(422, "Check the dataset, coordinates and date range of up to 366 complete UTC days.")
    key = req.dataset, req.lat, req.lon, req.start, req.end
    cached = _series.get(key)
    if cached and cached[0] > time.monotonic():
        return cached[1]
    try:
        result = await asyncio.to_thread(bounded, readers, public.fetch_series, req)
    except public.StaleRun:
        return failure(424, "Forecast run expired. Try another model.")
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 429:
            return failure(429, "The source is rate limited. Retry later.")
        return failure(424, "The source has no accessible file for this query.")
    except Exception as exc:
        log.warning("[lab] %s unavailable (%s)", req.dataset, type(exc).__name__)
        return failure(424, "No verified data for this location and period. Try another point or period.")
    if isinstance(result, dict):
        if req.dataset in public.HISTORY:
            ttl = 1800
        else:
            ttl = min(300, datetime.fromisoformat(result["expires_at"]).timestamp()-time.time())
            if ttl <= 0:
                return failure(424, "Forecast expired during retrieval.")
        _series[key] = (time.monotonic()+ttl, result)
        if len(_series) > 48:
            _series.popitem(last=False)
    return result


@api.post("/runs")
async def run(request: Request):
    raw = await request.body()
    if len(raw) > 1 << 20:
        return failure(413, "Reduce the number of distinct value pairs.")
    stop = threading.Event()

    def compute():
        try:
            spec = Scenario.model_validate_json(raw)
        except ValidationError:
            return failure(422, "Check input pairs, units, counts, seed and simulation limits.")
        try:
            return simulate(spec, stop.is_set)
        except InterruptedError:
            return failure(499, "Cancelled")

    task = asyncio.create_task(asyncio.to_thread(bounded, jobs, compute))
    try:
        while not task.done():
            await asyncio.wait([task], timeout=.1)
            if not task.done() and await request.is_disconnected():
                stop.set()
        return await task
    finally:
        stop.set()
