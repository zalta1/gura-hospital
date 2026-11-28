"""Presley's outreach/messaging tests, ported to PR #2's engagement API.

POST /engagements (pending_approval) -> staff approve (POST /engagements/{id}/approve or /reviews/{id}/approve)
-> dispatched through app/messaging (fake SMS provider) -> status "sent" with provider_message_id.
Synthetic data only.
"""

import logging
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import get_settings
from app.core.rate_limit import limiter
from app.db.base import Base
from app.db.models import EngagementLog, EngagementStatus, Organization, Patient
from app.db.session import SessionLocal, engine
from app.jobs.scheduler import dispatch_approved_engagements
from app.main import create_app
from app.messaging.fake import FakeSmsProvider, mask_number
from app.seed_p1 import seed_p1
from app.services.engagements import ensure_delivery_columns

SYN_PHONE_MRN = "GURA-SYN-0002"


@pytest.fixture(scope="module")
def client() -> TestClient:
    Base.metadata.create_all(bind=engine)
    seed_p1()
    limiter._hits.clear()
    return TestClient(create_app())


@pytest.fixture(scope="module")
def staff(client) -> dict:
    r = client.post("/auth/demo-login", json={"persona": "staff"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture()
def settings(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "fake_sms_force_failure", False)
    monkeypatch.setattr(s, "sms_provider", "fake")
    return s


def _patient_id(mrn: str = SYN_PHONE_MRN) -> str:
    with SessionLocal() as db:
        return str(db.scalar(select(Patient.id).where(Patient.mrn == mrn)))


def _patient_without_phone() -> str:
    with SessionLocal() as db:
        org = db.scalar(select(Organization).where(Organization.slug == "gura-hospital"))
        p = Patient(organization_id=org.id, first_name="SYN", last_name=f"NoPhone{uuid4().hex[:6]}", phone=None)
        db.add(p)
        db.commit()
        return str(p.id)


def _create(client, staff, patient_id=None, channel="sms", message="SYN: please call Gura Hospital.") -> dict:
    body = {"related_type": "booking", "channel": channel, "message": message,
            "patient_id": patient_id or _patient_id()}
    r = client.post("/engagements", json=body, headers=staff)
    assert r.status_code == 201, r.text
    return r.json()


def _approve(client, staff, eng_id, approve=True) -> dict:
    r = client.post(f"/engagements/{eng_id}/approve", json={"approve": approve}, headers=staff)
    assert r.status_code == 200, r.text
    return r.json()


def _row(eng_id) -> EngagementLog:
    with SessionLocal() as db:
        return db.get(EngagementLog, UUID(eng_id))


# ---- approval gating ----
def test_pending_engagement_is_never_sent(client, staff, settings) -> None:
    eng = _create(client, staff)
    assert eng["status"] == "pending_approval"
    assert eng["provider_message_id"] is None and eng["sent_at"] is None and eng["delivery_attempts"] == 0
    # The scheduler only touches approved rows.
    with SessionLocal() as db:
        dispatch_approved_engagements(db)
        db.commit()
    assert _row(eng["id"]).status == EngagementStatus.pending_approval
    # Manual send is refused until staff approve.
    r = client.post(f"/engagements/{eng['id']}/send", headers=staff)
    assert r.status_code == 409


def test_rejected_engagement_is_never_sent(client, staff, settings) -> None:
    eng = _approve(client, staff, _create(client, staff)["id"], approve=False)
    assert eng["status"] == "rejected" and eng["provider_message_id"] is None and eng["delivery_attempts"] == 0
    assert client.post(f"/engagements/{eng['id']}/send", headers=staff).status_code == 409


# ---- fake provider delivery ----
def test_approved_engagement_sends_via_fake_provider(client, staff, settings, caplog) -> None:
    eng = _create(client, staff, message="SYN: your appointment reminder.")
    with caplog.at_level(logging.INFO, logger="app.messaging.fake"):
        sent = _approve(client, staff, eng["id"])
    assert sent["status"] == "sent"
    assert sent["provider"] == "fake" and sent["provider_message_id"].startswith("fake-")
    assert sent["sent_at"] and sent["delivery_error"] is None and sent["delivery_attempts"] == 1
    # Logs never contain the message body or the full phone number.
    text = caplog.text
    assert "[fake-sms]" in text and "appointment reminder" not in text and "700000102" not in text
    # Already sent: cannot be approved or sent again.
    assert client.post(f"/engagements/{eng['id']}/approve", json={"approve": True}, headers=staff).status_code == 409
    assert client.post(f"/engagements/{eng['id']}/send", headers=staff).status_code == 409


def test_approval_via_reviews_queue_sends(client, staff, settings) -> None:
    eng = _create(client, staff)
    r = client.post(f"/reviews/{eng['review_action_id']}/approve", headers=staff)
    assert r.status_code == 200 and r.json()["ok"] is True
    row = _row(eng["id"])
    assert row.status == EngagementStatus.sent and row.provider_message_id.startswith("fake-")


def test_reject_via_reviews_queue_does_not_send(client, staff, settings) -> None:
    eng = _create(client, staff)
    assert client.post(f"/reviews/{eng['review_action_id']}/reject", headers=staff).status_code == 200
    row = _row(eng["id"])
    assert row.status == EngagementStatus.rejected and row.provider_message_id is None


def test_call_channel_is_approved_but_not_dispatched(client, staff, settings) -> None:
    sent = _approve(client, staff, _create(client, staff, channel="call")["id"])
    assert sent["status"] == "approved" and sent["delivery_attempts"] == 0 and sent["provider_message_id"] is None


def test_patient_without_phone_is_not_sent(client, staff, settings) -> None:
    res = _approve(client, staff, _create(client, staff, patient_id=_patient_without_phone())["id"])
    assert res["status"] == "approved"
    assert "no phone" in res["delivery_error"] and res["provider_message_id"] is None


# ---- failure / retry ----
def test_provider_failure_keeps_approved_and_manual_retry_succeeds(client, staff, settings, monkeypatch) -> None:
    monkeypatch.setattr(settings, "fake_sms_force_failure", True)
    res = _approve(client, staff, _create(client, staff)["id"])
    assert res["status"] == "approved"  # decision stored even though delivery failed
    assert "Simulated" in res["delivery_error"] and res["delivery_attempts"] == 1

    r = client.post(f"/engagements/{res['id']}/send", headers=staff)
    assert r.status_code == 200 and r.json()["status"] == "approved" and r.json()["delivery_attempts"] == 2

    monkeypatch.setattr(settings, "fake_sms_force_failure", False)
    r = client.post(f"/engagements/{res['id']}/send", headers=staff)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "sent" and out["delivery_error"] is None and out["delivery_attempts"] == 3


def test_unknown_provider_is_handled_without_crashing(client, staff, settings, monkeypatch) -> None:
    monkeypatch.setattr(settings, "sms_provider", "carrier-pigeon")
    res = _approve(client, staff, _create(client, staff)["id"])
    assert res["status"] == "approved" and "Unknown SMS provider" in res["delivery_error"]


def test_scheduler_retries_failed_engagements_up_to_max_attempts(client, staff, settings, monkeypatch) -> None:
    monkeypatch.setattr(settings, "engagement_max_delivery_attempts", 2)
    monkeypatch.setattr(settings, "fake_sms_force_failure", True)
    stuck = _approve(client, staff, _create(client, staff)["id"])  # attempt 1 fails
    later = _approve(client, staff, _create(client, staff)["id"])  # attempt 1 fails
    with SessionLocal() as db:
        dispatch_approved_engagements(db)  # attempt 2 fails for both -> both hit the cap
        db.commit()
    assert _row(stuck["id"]).delivery_attempts == 2

    monkeypatch.setattr(settings, "fake_sms_force_failure", False)
    with SessionLocal() as db:
        dispatch_approved_engagements(db)  # capped: not retried every tick
        db.commit()
    assert _row(stuck["id"]).status == EngagementStatus.approved and _row(stuck["id"]).delivery_attempts == 2

    monkeypatch.setattr(settings, "engagement_max_delivery_attempts", 3)
    with SessionLocal() as db:
        sent = dispatch_approved_engagements(db)
        db.commit()
    assert sent >= 2
    for eng_id in (stuck["id"], later["id"]):
        row = _row(eng_id)
        assert row.status == EngagementStatus.sent and row.provider_message_id.startswith("fake-")


# ---- opt-out via inbound replies ----
def test_stop_reply_opts_patient_out_and_start_opts_back_in(client, staff, settings) -> None:
    pid = _patient_id("GURA-SYN-0003")

    def inbound(text):
        r = client.post("/engagements", json={"related_type": "booking", "channel": "sms", "direction": "inbound",
                                              "message": text, "patient_id": pid}, headers=staff)
        assert r.status_code == 201 and r.json()["status"] == "received"

    inbound("stop")
    res = _approve(client, staff, _create(client, staff, patient_id=pid)["id"])
    assert res["status"] == "approved" and "opted out" in res["delivery_error"]

    inbound("START")
    res = _approve(client, staff, _create(client, staff, patient_id=pid)["id"])
    assert res["status"] == "sent"


# ---- auth ----
def test_patient_and_anonymous_cannot_create_approve_or_send(client, staff, settings) -> None:
    eng = _create(client, staff)
    r = client.post("/auth/patient-token", json={"phone": "+254700000101", "hospital_id": "GURA-SYN-0001"})
    patient = {"Authorization": f"Bearer {r.json()['access_token']}"}
    for headers, code in ((patient, 403), ({}, 401)):
        assert client.post(f"/engagements/{eng['id']}/approve", json={"approve": True},
                           headers=headers).status_code == code
        assert client.post(f"/engagements/{eng['id']}/send", headers=headers).status_code == code
        assert client.post("/engagements", json={"related_type": "booking", "channel": "sms", "message": "SYN"},
                           headers=headers).status_code == code
        assert client.get("/engagements", headers=headers).status_code == code
    assert _row(eng["id"]).status == EngagementStatus.pending_approval
    assert client.post(f"/engagements/{uuid4()}/send", headers=staff).status_code == 404


# ---- history ----
def test_history_lists_engagements_for_patient(client, staff, settings) -> None:
    pid = _patient_id()
    eng = _create(client, staff, patient_id=pid)
    r = client.get(f"/engagements?patient_id={pid}", headers=staff)
    assert r.status_code == 200
    rows = r.json()["engagements"]
    assert eng["id"] in {e["id"] for e in rows} and all(e["patient_id"] == pid for e in rows)
    r = client.get("/engagements?status=pending_approval", headers=staff)
    assert all(e["status"] == "pending_approval" for e in r.json()["engagements"])


# ---- unit bits ----
def test_fake_provider_and_masking() -> None:
    assert FakeSmsProvider().send("+254700000999", "SYN", "GURA").provider_message_id.startswith("fake-")
    with pytest.raises(Exception):
        FakeSmsProvider(fail=True).send("+254700000999", "SYN", "GURA")
    assert mask_number("+254 700 000 999") == "***0999" and mask_number("") == "***"


def test_ensure_delivery_columns_is_idempotent() -> None:
    ensure_delivery_columns(engine)
    ensure_delivery_columns(engine)
