"""The AI layer's ONLY window into hospital data: the Track B REST API. No DB access, ever."""
from __future__ import annotations

import httpx

from .config import settings


class DataAPIError(RuntimeError):
    def __init__(self, status: int, detail: str):
        super().__init__(f"data API {status}: {detail}")
        self.status = status
        self.detail = detail


class DataClient:
    def __init__(self, base_url: str | None = None, actor: str = "ai:claude", transport: httpx.BaseTransport | None = None):
        headers = {"X-Actor": actor, "X-Role": "service_account"}
        if settings.data_api_key:
            headers["X-API-Key"] = settings.data_api_key
        self._c = httpx.Client(base_url=base_url or settings.data_api_url, headers=headers, timeout=15.0,
                               transport=transport)

    def _req(self, method: str, path: str, **kw):
        r = self._c.request(method, path, **kw)
        if r.status_code >= 400:
            try:
                detail = r.json().get("detail", r.text)
            except Exception:  # noqa: BLE001
                detail = r.text
            raise DataAPIError(r.status_code, str(detail))
        return r.json()

    def patient_search(self, **params) -> dict:
        return self._req("GET", "/patients/search", params={k: v for k, v in params.items() if v})

    def patient_summary(self, patient_id: str) -> dict:
        return self._req("GET", f"/patients/{patient_id}/summary")

    def lab_lookup(self, **params) -> dict:
        return self._req("GET", "/labs/lookup", params={k: v for k, v in params.items() if v})

    def resolve_test(self, q: str) -> dict:
        return self._req("GET", "/labs/tests/resolve", params={"q": q})

    def free_slots(self, clinic: str | None = None, on: str | None = None) -> list[dict]:
        return self._req("GET", "/bookings/slots", params={k: v for k, v in {"clinic": clinic, "on": on}.items() if v})

    def create_booking(self, body: dict) -> dict:
        return self._req("POST", "/bookings", json=body)

    def feedback(self, body: dict) -> dict:
        return self._req("POST", "/feedback", json=body)

    def create_followup(self, body: dict) -> dict:
        return self._req("POST", "/followups", json=body)

    def log_engagement(self, body: dict) -> dict:
        return self._req("POST", "/engagement", json=body)
