"""Keyless point retrieval from Open-Meteo's public CC BY 4.0 data distribution.

See https://registry.opendata.aws/open-meteo/ and https://github.com/open-meteo/open-data
No free hosted forecast API calls, credentials, geocoding or customer identifiers.
"""
from __future__ import annotations

import time
from datetime import datetime, timezone

import httpx
from omfiles import OmFileReader

ORIGIN = "https://openmeteo.s3.us-west-2.amazonaws.com"
DOMAIN = "ecmwf_ifs025"
FIELDS = ("temperature_2m", "precipitation", "wind_u_component_10m",
          "wind_v_component_10m", "wind_gusts_10m")
BLOCK = 32768


class DataError(ValueError):
    """An unverified file, coordinate, time axis or data value."""


class PublicFile:
    """Small, bounded fsspec-compatible backend. Each object is pinned by ETag."""

    def __init__(self, client: httpx.Client, run: datetime, variable: str, deadline: float):
        if variable not in FIELDS:
            raise DataError("Unsupported field")
        self.client = client
        self.path = f"/data_run/{DOMAIN}/{run:%Y/%m/%d/%H00Z}/{variable}.om"
        self.deadline = deadline
        self.cache = {}
        self.available = 1 << 20
        response = client.head(ORIGIN + self.path, timeout=self.timeout())
        response.raise_for_status()
        self.length = int(response.headers["Content-Length"])
        self.etag = response.headers["ETag"]
        if self.length < 32 or not self.etag:
            raise DataError("Invalid OM object metadata")

    def timeout(self):
        left = self.deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError("Forecast time budget exhausted")
        return min(left, 4.0)

    def size(self, path):
        if path != self.path:
            raise DataError("Unexpected OM object")
        return self.length

    def cat_file(self, path, start, end):
        if path != self.path or not 0 <= start <= end <= self.length or end - start > 1 << 20:
            raise DataError("Invalid OM byte range")
        if start == end:
            return b""
        first = start // BLOCK * BLOCK
        stop = min(self.length, ((end + BLOCK - 1) // BLOCK) * BLOCK)
        for offset, data in self.cache.items():
            if offset <= start and end <= offset + len(data):
                return data[start-offset:end-offset]
        self.available -= stop - first
        if self.available < 0:
            raise DataError("Point exceeds transfer limit")
        headers = {"Range": f"bytes={first}-{stop-1}", "If-Match": self.etag, "Accept-Encoding": "identity"}
        with self.client.stream("GET", ORIGIN + path, headers=headers, timeout=self.timeout()) as r:
            if (r.status_code != 206 or r.headers.get("ETag") != self.etag
                    or r.headers.get("Content-Range") != f"bytes {first}-{stop-1}/{self.length}"
                    or int(r.headers.get("Content-Length", -1)) != stop - first):
                raise DataError("Unverified partial object")
            data = r.read()
        if len(data) != stop - first:
            raise DataError("Truncated OM block")
        self.cache[first] = data
        return data[start-first:end-first]


def point_series(client, run, variable, y, x, deadline):
    backend = PublicFile(client, run, variable, deadline)
    with OmFileReader.from_fsspec(backend, backend.path) as root:
        if not root.is_array or root.shape[:2] != (721, 1440) or len(root.shape) != 3 or root.shape[2] > 512:
            raise DataError(f"Unexpected IFS dimensions {root.shape}")
        with root.get_child_by_name("time") as times:
            if times.shape != (root.shape[2],):
                raise DataError("Time axis length mismatch")
            stamps = times[:].tolist()
        values = root[y:y+1, x:x+1, :].reshape(-1).tolist()
    return stamps, values, backend.etag
