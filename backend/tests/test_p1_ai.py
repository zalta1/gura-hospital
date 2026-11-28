from datetime import date, timedelta
from uuid import UUID

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.rate_limit import limiter
from app.db.base import Base
from app.db.models import LabOrder, Patient
from app.db.session import SessionLocal, engine
from app.main import create_app
from app.seed_p1 import seed_p1
from app.services import ai
from app.services.actor import nairobi_today

FAKE_KEY = "sk-ant-test-DO-NOT-LEAK-123"


@pytest.fixture(autouse=True)
def _no_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_MODEL", raising=False)


@pytest.fixture(scope="module")
def client() -> TestClient:
    Base.metadata.create_all(bind=engine)
    seed_p1()
    limiter._hits.clear()
    return TestClient(create_app())


@pytest.fixture(scope="module")
def staff_headers(client) -> dict:
    r = client.post("/auth/demo-login", json={"persona": "staff"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture(scope="module")
def patient_headers(client) -> dict:  # SYN Mohammed Ahmed, GURA-SYN-0001
    r = client.post("/auth/patient-token", json={"phone": "+254700000101", "hospital_id": "GURA-SYN-0001"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _lab_id(mrn: str, code: str) -> str:
    with SessionLocal() as db:
        patient = db.scalar(select(Patient).where(Patient.mrn == mrn))
        return str(db.scalar(select(LabOrder.id).where(LabOrder.patient_id == patient.id, LabOrder.test_code == code)))


# ---- parse-booking fallback (pure function) ----
MONDAY = date(2026, 11, 30)


@pytest.mark.parametrize(
    "text,dept",
    [
        ("I want to see the eye doctor", "ophthalmology"),
        ("Nataka kuona daktari wa macho", "ophthalmology"),
        ("My baby has been coughing", "paediatrics"),
        ("mtoto wangu", "paediatrics"),
        ("I am pregnant and need a checkup", "maternity"),
        ("Meno yangu yanauma", "dental"),
        ("toothache", "dental"),
        ("sugar clinic review", "diabetes clinic"),
        ("kisukari", "diabetes clinic"),
        ("I need to see a doctor", "general OPD"),
    ],
)
def test_fallback_department(text, dept) -> None:
    assert ai.parse_booking_fallback(text, MONDAY).department == dept


@pytest.mark.parametrize(
    "text,expected",
    [
        ("today please", MONDAY),
        ("leo", MONDAY),
        ("tomorrow", MONDAY + timedelta(days=1)),
        ("kesho asubuhi", MONDAY + timedelta(days=1)),
        ("keshokutwa", MONDAY + timedelta(days=2)),
        ("next Tuesday", MONDAY + timedelta(days=1)),
        ("on Monday", MONDAY + timedelta(days=7)),  # next occurrence, never today
        ("Ijumaa", MONDAY + timedelta(days=4)),
        ("whenever", None),
    ],
)
def test_fallback_date(text, expected) -> None:
    assert ai.parse_booking_fallback(text, MONDAY).preferred_date == expected


@pytest.mark.parametrize(
    "text,window",
    [
        ("morning", "morning"), ("asubuhi", "morning"), ("in the afternoon", "afternoon"),
        ("mchana", "afternoon"), ("evening", "evening"), ("jioni", "evening"), ("any time", None),
    ],
)
def test_fallback_time_window(text, window) -> None:
    assert ai.parse_booking_fallback(text, MONDAY).preferred_time_window == window


@pytest.mark.parametrize(
    "text,phone",
    [
        ("my number 0712 345 678", "+254712345678"),
        ("call +254 712-345-678", "+254712345678"),
        ("namba 0110123456", "+254110123456"),
        ("no phone here 12345", None),
    ],
)
def test_fallback_phone(text, phone) -> None:
    assert ai.parse_booking_fallback(text, MONDAY).phone == phone


def test_parse_booking_endpoint_plan_example(client, staff_headers) -> None:
    text = "Habari, I want to see the eye doctor next Tuesday morning, my number 0712 345 678"
    r = client.post("/ai/parse-booking", json={"text": text}, headers=staff_headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["department"] == "ophthalmology"
    assert body["preferred_time_window"] == "morning"
    assert body["phone"] == "+254712345678"
    d = date.fromisoformat(body["preferred_date"])
    assert d.weekday() == 1 and nairobi_today() < d <= nairobi_today() + timedelta(days=7)
    assert body["needs_staff_review"] is True
    assert body["source"] == "fallback"
    assert 0.0 <= body["confidence"] <= 1.0


def test_parse_booking_patient_allowed_never_books(client, staff_headers, patient_headers) -> None:
    before = len(client.get("/bookings", headers=staff_headers).json()["bookings"])
    r = client.post("/ai/parse-booking", json={"text": "kesho jioni, mtoto"}, headers=patient_headers)
    assert r.status_code == 200, r.text
    assert r.json()["needs_staff_review"] is True
    assert len(client.get("/bookings", headers=staff_headers).json()["bookings"]) == before


def test_parse_booking_auth_and_validation(client, staff_headers) -> None:
    assert client.post("/ai/parse-booking", json={"text": "eye"}).status_code == 401
    assert client.post("/ai/parse-booking", json={"text": "   "}, headers=staff_headers).status_code == 422


# ---- explain-status ----
@pytest.mark.parametrize("mrn,code", [("GURA-SYN-0001", "CBC"), ("GURA-SYN-0003", "MRDT"),
                                      ("GURA-SYN-0002", "LIPID"), ("GURA-SYN-0001", "HBA1C")])
def test_explain_status_safe_for_every_seed_lab(client, staff_headers, mrn, code) -> None:
    lab_id = _lab_id(mrn, code)
    r = client.post("/ai/explain-status", json={"lab_id": lab_id}, headers=staff_headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["lab_id"] == lab_id and body["source"] == "fallback"
    assert body["explanation"].endswith(ai.SAFETY_LINE)
    assert not ai.contains_diagnosis_language(body["explanation"])
    assert "malaria" not in body["explanation"].lower()  # test name never leaks into the text


def test_explain_status_mentions_stuck(client, staff_headers) -> None:
    r = client.post("/ai/explain-status", json={"lab_id": _lab_id("GURA-SYN-0001", "CBC")}, headers=staff_headers)
    assert r.json()["status"] == "in_lab"
    assert "longer than we expect" in r.json()["explanation"]


def test_explain_status_patient_scoping(client, patient_headers) -> None:
    own = client.post("/ai/explain-status", json={"lab_id": _lab_id("GURA-SYN-0001", "CBC")}, headers=patient_headers)
    assert own.status_code == 200, own.text
    other = client.post("/ai/explain-status", json={"lab_id": _lab_id("GURA-SYN-0003", "MRDT")}, headers=patient_headers)
    assert other.status_code == 404
    missing = client.post(
        "/ai/explain-status", json={"lab_id": "00000000-0000-0000-0000-000000000000"}, headers=patient_headers
    )
    assert missing.status_code == 404
    assert client.post("/ai/explain-status", json={"lab_id": _lab_id("GURA-SYN-0001", "CBC")}).status_code == 401


def test_diagnosis_guard() -> None:
    for bad in ("Your malaria test is positive.", "This suggests an infection.", "Results show low levels.",
                "You may need treatment.", "Your diagnosis is ready."):
        assert ai.contains_diagnosis_language(bad), bad
    assert not ai.contains_diagnosis_language("Your sample is being processed. " + ai.SAFETY_LINE)


# ---- Claude path (mocked transport) ----
class _FakeResp:
    def __init__(self, text: str):
        self._text = text

    def raise_for_status(self) -> None:
        pass

    def json(self) -> dict:
        return {"content": [{"type": "text", "text": self._text}]}


def test_claude_failure_falls_back(client, staff_headers, monkeypatch, caplog) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", FAKE_KEY)
    monkeypatch.setenv("GURA_AI_MODE", "auto")
    calls = []

    def boom(*args, **kwargs):
        calls.append(kwargs)
        raise httpx.ConnectError("network down")

    monkeypatch.setattr(ai.httpx, "post", boom)
    r = client.post("/ai/parse-booking", json={"text": "eye doctor kesho asubuhi 0712345678"}, headers=staff_headers)
    assert r.status_code == 200 and r.json()["source"] == "fallback"
    assert r.json()["department"] == "ophthalmology"
    r2 = client.post("/ai/explain-status", json={"lab_id": _lab_id("GURA-SYN-0001", "CBC")}, headers=staff_headers)
    assert r2.status_code == 200 and r2.json()["source"] == "fallback"
    assert len(calls) == 2
    assert calls[0]["timeout"] == 8.0 and calls[0]["headers"]["anthropic-version"] == "2023-06-01"
    assert calls[0]["json"]["model"] == "claude-sonnet-4-5"
    assert FAKE_KEY not in r.text + r2.text + caplog.text


def test_claude_success_is_validated(monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", FAKE_KEY)
    monkeypatch.setenv("GURA_AI_MODE", "auto")
    tomorrow = (nairobi_today() + timedelta(days=1)).isoformat()
    payload = (
        '```json\n{"department":"dental","preferred_date":"%s","preferred_time_window":"evening",'
        '"phone":"0712 345 678","confidence":0.95,"needs_staff_review":false}\n```' % tomorrow
    )
    monkeypatch.setattr(ai.httpx, "post", lambda *a, **k: _FakeResp(payload))
    draft = ai.parse_booking("meno kesho jioni")
    assert draft.source == "claude" and draft.department == "dental"
    assert draft.phone == "+254712345678" and draft.needs_staff_review is True


def test_claude_invalid_output_falls_back(monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", FAKE_KEY)
    monkeypatch.setenv("GURA_AI_MODE", "auto")
    monkeypatch.setattr(ai.httpx, "post", lambda *a, **k: _FakeResp('{"department":"cardiology","confidence":3}'))
    draft = ai.parse_booking("eye doctor")
    assert draft.source == "fallback" and draft.department == "ophthalmology"


def test_claude_diagnosis_words_rejected(client, monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", FAKE_KEY)
    monkeypatch.setenv("GURA_AI_MODE", "auto")
    with SessionLocal() as db:
        lab = db.get(LabOrder, UUID(_lab_id("GURA-SYN-0003", "MRDT")))
        monkeypatch.setattr(ai.httpx, "post", lambda *a, **k: _FakeResp('{"explanation":"Your malaria test is positive."}'))
        text, source = ai.explain_status(lab)
        assert source == "fallback" and not ai.contains_diagnosis_language(text)

        monkeypatch.setattr(ai.httpx, "post", lambda *a, **k: _FakeResp('{"explanation":"Your test is done and awaits review."}'))
        text, source = ai.explain_status(lab)
        assert source == "claude" and text.endswith(ai.SAFETY_LINE)
