"""Public-data smoke check. Only an example grid cell in Mumbai is read."""
import os
import time
import warnings
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from adapters.open_meteo_data import DOMAIN, FIELDS, ORIGIN, point_series


@pytest.mark.skipif(os.getenv("GITHUB_ACTIONS") != "true" and os.getenv("METEORIUM_TEST_OPEN_DATA") != "1",
                    reason="requires public Open-Meteo data access")
def test_open_data_mumbai():
    with httpx.Client(timeout=5, follow_redirects=False, trust_env=False) as client:
        response = client.get(f"{ORIGIN}/data/{DOMAIN}/static/meta.json")
        response.raise_for_status()
        meta = response.json()
        warnings.warn("OM metadata " + str({k:v for k,v in meta.items() if isinstance(v, int)}))
        initial = datetime.fromtimestamp(meta["last_run_initialisation_time"], timezone.utc)
        for delta in (0, 6, 12):
            run = initial - timedelta(hours=delta)
            info = client.get(f"{ORIGIN}/data_run/{DOMAIN}/{run:%Y/%m/%d/%H00Z}/meta.json")
            if info.status_code == 200:
                break
        info.raise_for_status()
        details = info.json()
        warnings.warn("OM run " + str(run) + " " + str(list(details)) + " " +
                      str([v for v in FIELDS if v in details.get("variables", [])]))
        failures = []
        for variable in FIELDS:
            try:
                stamps, values, _ = point_series(client, run, variable, 436, 1012, time.monotonic()+12)
                warnings.warn(f"OM {variable} {len(stamps)} {stamps[:2]} {stamps[-1]} {values[:2]}")
                assert len(stamps) == len(values) > 20
            except Exception as exc:
                failures.append((variable, type(exc).__name__, str(exc)[:220]))
        assert not failures, failures
