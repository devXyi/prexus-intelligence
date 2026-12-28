import asyncio
import os
import warnings
import httpx
import pytest
from adapters.discovery import Search, discover


@pytest.mark.skipif(os.getenv("GITHUB_ACTIONS") != "true" and os.getenv("METEORIUM_TEST_SERIES") != "1",
                    reason="external metadata check")
def test_public_catalogues():
    results = asyncio.run(discover(Search(query="rainfall")))["results"]
    for item in results:
        warnings.warn(f"Source check {item['catalogue']} {item['status']} {len(item['records'])}")
    assert all(item["records"] for item in results)
