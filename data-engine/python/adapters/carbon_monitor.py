"""Carbon Monitor stays offline until the deployment has approved rights and a validated schema."""
from adapters.base import BaseAdapter, TelemetryRecord


class CarbonMonitorAdapter(BaseAdapter):
    SOURCE_NAME = "Carbon Monitor"

    def __init__(self, *args, **kwargs):
        super().__init__()

    async def fetch(self, lat: float, lon: float, **kwargs) -> list[TelemetryRecord]:
        self._mark_failure("Carbon Monitor unavailable pending source review")
        return []

    async def _fetch_raw(self, lat: float, lon: float, **kwargs) -> dict:
        raise RuntimeError("Carbon Monitor unavailable pending source review")
