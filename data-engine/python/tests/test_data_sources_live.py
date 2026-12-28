"""Live reads use public reference points only."""
from datetime import date
import os
import warnings
from concurrent.futures import ThreadPoolExecutor

import pytest
from adapters.public_series import HISTORY, FORECASTS, SeriesRequest, fetch_series


@pytest.mark.skipif(os.getenv("METEORIUM_TEST_SERIES") != "1",
                    reason="requires external public datasets")
def test_public_points(monkeypatch):
    monkeypatch.setenv("METEORIUM_OPEN_DATA", "1")
    def read(key):
        coords = (15.0, 68.0) if key in ("ecmwf_wam025", "ncep_gfswave025") else (19.076,72.878)
        dates = dict(start=date(2024,1,1),end=date(2024,1,28)) if key in HISTORY else {}
        try:
            block = fetch_series(SeriesRequest(dataset=key,lat=coords[0],lon=coords[1],**dates))
            assert block["quality"] == "complete"
            assert len(block["rows"]) == (28 if dates else 4)
            return f"{key} {block['quality']} {len(block['rows'])}"
        except Exception as e:
            return f"{key} failed {type(e).__name__} {str(e)[:120]}"
    with ThreadPoolExecutor(3) as pool:
        results = list(pool.map(read,[*HISTORY,*FORECASTS]))
    for result in results:
        warnings.warn("Source check " + result)
    assert all("failed" not in r for r in results)
