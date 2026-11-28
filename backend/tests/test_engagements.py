"""Engagements, fake SMS adapter, inbound simulator and scheduler delivery.

Runs against an isolated in-memory SQLite database (never touches gura.db). Fictional data only.
"""

from __future__ import annotations

import os
import sys
from datetime import datetime, timedelta, timezone
from uuid import uuid4

backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.core.rate_limit import limiter
from app.core.security import create_access_token
from app.db.base import Base
from app.db.models import (
    AuditLog,
    FollowUpMessage,
    FollowUpPlan,
    NotificationLog,
    Organization,
    Patient,
    PatientResponse,
    Role,
    User,
)
from app.db.session import get_db
from app.jobs.scheduler import process_due_followups
from app.main import app

PATIENT_PHONE = "555-010-1001"
MESSAGE = "Your clinic follow-up is due. Reply to confirm."


@pytest.fixture()
def env(monkeypatch):
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool, future=True
    )
    Base.metadata.create_all(bind=engine)
    TestSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, class_=Session)

    def override_get_db():
        db = TestSession()
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    limiter._hits.clear()
    settings = get_settings()
    monkeypatch.setattr(settings, "fake_sms_force_failure", False)
    monkeypatch.setattr(settings, "sms_provider", "fake")
    monkeypatch.setattr(settings, "sms_simulator_enabled", True)
    monkeypatch.setattr(settings, "environment", "test")

    db = TestSession()
    org = Organization(slug="test-org", name="Test Org", timezone="UTC")
    other_org = Organization(slug="other-org", name="Other Org", timezone="UTC")
    db.add_all([org, other_org])
    db.flush()

    def user(email: str, org_id) -> User:
        u = User(organization_id=org_id, email=email, password_hash="x", full_name=email)
        db.add(u)
        db.flush()
        return u

    staff = user("staff@test.example", org.id)
    agent = user("agent@test.example", org.id)
    patient_user = user("pat@test.example", org.id)
    other_staff = user("staff@other.example", other_org.id)
    patient = Patient(
        organization_id=org.id,
        user_id=patient_user.id,
        first_name="Test",
        last_name="Patient",
        phone=PATIENT_PHONE,
    )
    patient2 = Patient(organization_id=org.id, first_name="Second", last_name="Patient", phone="555-010-2002")
    no_phone = Patient(organization_id=org.id, first_name="No", last_name="Phone", phone=None)
    db.add_all([patient, patient2, no_phone])
    db.commit()

    def token(u: User, role: Role, org_id=org.id, **extra) -> dict:
        claims = {"sub": str(u.id), "org": str(org_id), "role": role.value, **extra}
        return {"Authorization": f"Bearer {create_access_token(claims)}"}

    ctx = {
        "client": TestClient(app),
        "Session": TestSession,
        "org_id": org.id,
        "patient_id": patient.id,
        "patient2_id": patient2.id,
        "no_phone_id": no_phone.id,
        "staff": token(staff, Role.staff),
        "agent": token(agent, Role.service_account),
        "patient": token(patient_user, Role.patient, patient_id=str(patient.id)),
        "other_staff": token(other_staff, Role.staff, org_id=other_org.id),
    }
    db.close()
    yield ctx
    app.dependency_overrides.pop(get_db, None)
    limiter._hits.clear()
    engine.dispose()


def _queue_message(env, patient_id=None, body: str = MESSAGE) -> dict:
    r = env["client"].post(
        "/followup-messages",
        json={"body": body, "patient_id": str(patient_id or env["patient_id"])},
        headers=env["staff"],
    )
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["status"] == "pending_review"
    assert data["approval_id"]
    return data


def _decide(env, approval_id: str, decision: str = "approve") -> None:
    r = env["client"].post(f"/reviews/{approval_id}/{decision}", json={}, headers=env["staff"])
    assert r.status_code == 200 and r.json() == {"ok": True}, r.text


def _engage(env, approval_id, patient_id=None, headers=None, **extra):
    payload = {
        "patient_id": str(patient_id or env["patient_id"]),
        "approval_id": str(approval_id),
        "channel": "sms",
        **extra,
    }
    return env["client"].post("/engagements", json=payload, headers=headers or env["staff"])


def _logs(env) -> list[NotificationLog]:
    with env["Session"]() as db:
        return list(db.scalars(select(NotificationLog).order_by(NotificationLog.created_at)).all())


def _message(env, message_id: str) -> FollowUpMessage:
    with env["Session"]() as db:
        from uuid import UUID

        return db.get(FollowUpMessage, UUID(message_id))


# ---------------------------------------------------------------- approval gate


def test_approved_engagement_sends_via_fake_adapter_and_logs(env):
    queued = _queue_message(env)
    _decide(env, queued["approval_id"])
    # Approval alone must not mark the message as sent.
    assert _message(env, queued["message_id"]).status == "approved"
    assert _logs(env) == []

    r = _engage(env, queued["approval_id"], message=MESSAGE)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["status"] == "sent"
    assert data["channel"] == "sms"
    assert data["provider"] == "fake"
    assert data["provider_message_id"].startswith("fake-")
    assert data["message_id"] == queued["message_id"]

    logs = _logs(env)
    assert len(logs) == 1
    log = logs[0]
    assert (log.direction, log.channel, log.status) == ("outbound", "sms", "sent")
    assert log.patient_id == env["patient_id"]
    assert log.to_number == PATIENT_PHONE
    assert log.body == MESSAGE
    assert log.created_at is not None
    assert str(log.approval_id) == queued["approval_id"]

    msg = _message(env, queued["message_id"])
    assert msg.status == "sent" and msg.sent_at is not None


def test_service_account_can_send_after_staff_approval(env):
    queued = _queue_message(env)
    _decide(env, queued["approval_id"])
    r = _engage(env, queued["approval_id"], headers=env["agent"])
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("decision", [None, "reject"])
def test_pending_or_rejected_approval_never_sends(env, decision):
    queued = _queue_message(env)
    if decision:
        _decide(env, queued["approval_id"], decision)
    r = _engage(env, queued["approval_id"])
    assert r.status_code == 403
    assert "not sent" in r.json()["detail"]
    assert _logs(env) == []
    assert _message(env, queued["message_id"]).status in ("pending_review", "rejected")
    with env["Session"]() as db:
        blocked = db.scalars(select(AuditLog).where(AuditLog.action == "engagement_blocked")).all()
        assert len(blocked) == 1  # The refused request is recorded in the audit log.


def test_missing_approval_never_sends(env):
    r = _engage(env, uuid4())
    assert r.status_code == 404
    assert _logs(env) == []


def test_approval_from_another_org_is_not_found(env):
    queued = _queue_message(env)
    _decide(env, queued["approval_id"])
    r = _engage(env, queued["approval_id"], headers=env["other_staff"])
    assert r.status_code == 404
    assert _logs(env) == []


def test_approval_for_a_different_tool_is_rejected(env):
    r = env["client"].post(
        "/followup-plans",
        json={"title": "Plan", "body": "Plan body", "patient_id": str(env["patient_id"])},
        headers=env["staff"],
    )
    approval_id = r.json()["approval_id"]
    _decide(env, approval_id)
    assert _engage(env, approval_id).status_code == 422
    assert _logs(env) == []


def test_approval_must_match_patient_and_message(env):
    queued = _queue_message(env)
    _decide(env, queued["approval_id"])

    r = _engage(env, queued["approval_id"], patient_id=env["patient2_id"])
    assert r.status_code == 422 and "patient" in r.json()["detail"]

    r = _engage(env, queued["approval_id"], message="Something staff never approved.")
    assert r.status_code == 422 and "differs" in r.json()["detail"]

    assert _logs(env) == []
    assert _message(env, queued["message_id"]).status == "approved"


def test_already_sent_message_is_not_sent_twice(env):
    queued = _queue_message(env)
    _decide(env, queued["approval_id"])
    assert _engage(env, queued["approval_id"]).status_code == 200
    r = _engage(env, queued["approval_id"])
    assert r.status_code == 409
    assert len(_logs(env)) == 1


def test_patient_role_cannot_send(env):
    queued = _queue_message(env)
    _decide(env, queued["approval_id"])
    r = _engage(env, queued["approval_id"], headers=env["patient"])
    assert r.status_code == 403
    assert _logs(env) == []


def test_unauthenticated_request_is_rejected(env):
    r = env["client"].post(
        "/engagements", json={"patient_id": str(env["patient_id"]), "approval_id": str(uuid4())}
    )
    assert r.status_code == 401


@pytest.mark.parametrize(
    "payload",
    [
        {"channel": "whatsapp"},
        {"message": ""},
        {"approval_id": "not-a-uuid"},
        {"patient_id": None},
    ],
)
def test_invalid_requests_are_rejected(env, payload):
    body = {"patient_id": str(env["patient_id"]), "approval_id": str(uuid4()), "channel": "sms", **payload}
    r = env["client"].post("/engagements", json=body, headers=env["staff"])
    assert r.status_code == 422
    assert _logs(env) == []


def test_patient_without_phone_is_not_sent(env):
    queued = _queue_message(env, patient_id=env["no_phone_id"])
    _decide(env, queued["approval_id"])
    r = _engage(env, queued["approval_id"], patient_id=env["no_phone_id"])
    assert r.status_code == 422
    assert _logs(env) == []


# ---------------------------------------------------------------- failures and limits


def test_provider_failure_is_logged_and_retry_succeeds(env, monkeypatch):
    queued = _queue_message(env)
    _decide(env, queued["approval_id"])

    monkeypatch.setattr(get_settings(), "fake_sms_force_failure", True)
    r = _engage(env, queued["approval_id"])
    assert r.status_code == 502
    data = r.json()
    assert data["status"] == "failed"
    assert "Simulated" in data["error"]
    logs = _logs(env)
    assert len(logs) == 1 and logs[0].status == "failed" and logs[0].error_message
    assert _message(env, queued["message_id"]).status == "failed"

    monkeypatch.setattr(get_settings(), "fake_sms_force_failure", False)
    r = _engage(env, queued["approval_id"])
    assert r.status_code == 200 and r.json()["status"] == "sent"
    assert [log.status for log in _logs(env)] == ["failed", "sent"]
    assert _message(env, queued["message_id"]).status == "sent"


def test_unknown_provider_is_handled_without_crashing(env, monkeypatch):
    queued = _queue_message(env)
    _decide(env, queued["approval_id"])
    monkeypatch.setattr(get_settings(), "sms_provider", "nonexistent")
    r = _engage(env, queued["approval_id"])
    assert r.status_code == 502
    assert "Unknown SMS provider" in r.json()["error"]
    assert _logs(env)[0].status == "failed"


def test_per_patient_rate_limit_blocks_flooding(env, monkeypatch):
    monkeypatch.setattr(get_settings(), "engagement_patient_rate_limit_per_minute", 1)
    first = _queue_message(env, body="First message")
    second = _queue_message(env, body="Second message")
    _decide(env, first["approval_id"])
    _decide(env, second["approval_id"])
    assert _engage(env, first["approval_id"]).status_code == 200
    r = _engage(env, second["approval_id"])
    assert r.status_code == 429
    assert len(_logs(env)) == 1
    assert _message(env, second["message_id"]).status == "approved"


def test_per_user_rate_limit_applies(env, monkeypatch):
    monkeypatch.setattr(get_settings(), "engagement_rate_limit_per_minute", 2)
    assert _engage(env, uuid4()).status_code == 404
    assert _engage(env, uuid4()).status_code == 404
    assert _engage(env, uuid4()).status_code == 429


# ---------------------------------------------------------------- inbound simulator


def test_inbound_reply_is_logged_and_threaded(env):
    queued = _queue_message(env)
    _decide(env, queued["approval_id"])
    sent = _engage(env, queued["approval_id"]).json()

    r = env["client"].post(
        "/engagements/inbound",
        json={"from_number": "+1 (555) 010-1001", "message": "Confirmed, thank you"},
        headers=env["staff"],
    )
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["direction"] == "inbound" and data["status"] == "received"
    assert data["patient_id"] == str(env["patient_id"])
    assert data["in_reply_to"] == sent["engagement_id"]
    assert data["consent_change"] is None

    inbound = [log for log in _logs(env) if log.direction == "inbound"]
    assert len(inbound) == 1
    assert inbound[0].body == "Confirmed, thank you"
    assert inbound[0].channel == "sms"
    with env["Session"]() as db:
        responses = db.scalars(select(PatientResponse)).all()
        assert len(responses) == 1 and responses[0].body == "Confirmed, thank you"


def test_inbound_unknown_number_is_rejected(env):
    r = env["client"].post(
        "/engagements/inbound",
        json={"from_number": "555-999-9999", "message": "hi"},
        headers=env["staff"],
    )
    assert r.status_code == 404
    assert _logs(env) == []


def test_stop_reply_opts_patient_out_and_start_opts_back_in(env):
    r = env["client"].post(
        "/engagements/inbound",
        json={"from_number": PATIENT_PHONE, "message": "stop"},
        headers=env["staff"],
    )
    assert r.json()["consent_change"] == "opted_out"

    queued = _queue_message(env)
    _decide(env, queued["approval_id"])
    r = _engage(env, queued["approval_id"])
    assert r.status_code == 403 and "opted out" in r.json()["detail"]
    assert [log.direction for log in _logs(env)] == ["inbound"]

    r = env["client"].post(
        "/engagements/inbound",
        json={"from_number": PATIENT_PHONE, "message": "START"},
        headers=env["staff"],
    )
    assert r.json()["consent_change"] == "opted_in"
    assert _engage(env, queued["approval_id"]).status_code == 200


def test_inbound_simulator_disabled_in_production(env, monkeypatch):
    monkeypatch.setattr(get_settings(), "environment", "production")
    r = env["client"].post(
        "/engagements/inbound",
        json={"from_number": PATIENT_PHONE, "message": "hi"},
        headers=env["staff"],
    )
    assert r.status_code == 404
    assert _logs(env) == []


def test_engagement_history_lists_both_directions(env):
    queued = _queue_message(env)
    _decide(env, queued["approval_id"])
    _engage(env, queued["approval_id"])
    env["client"].post(
        "/engagements/inbound",
        json={"from_number": PATIENT_PHONE, "message": "Thanks"},
        headers=env["staff"],
    )
    r = env["client"].get(f"/engagements?patient_id={env['patient_id']}", headers=env["staff"])
    assert r.status_code == 200
    items = r.json()["items"]
    assert sorted(i["direction"] for i in items) == ["inbound", "outbound"]
    assert env["client"].get("/engagements", headers=env["patient"]).status_code == 403


# ---------------------------------------------------------------- scheduler + health


def test_scheduler_sends_due_approved_plans_through_fake_adapter(env, monkeypatch):
    with env["Session"]() as db:
        past = datetime.now(timezone.utc) - timedelta(minutes=5)
        due = FollowUpPlan(
            organization_id=env["org_id"], patient_id=env["patient_id"], title="Due",
            body="Time for your check-up.", status="approved", scheduled_for=past,
        )
        pending = FollowUpPlan(
            organization_id=env["org_id"], patient_id=env["patient_id"], title="Pending",
            body="Not approved.", status="pending_review", scheduled_for=past,
        )
        future = FollowUpPlan(
            organization_id=env["org_id"], patient_id=env["patient_id"], title="Future",
            body="Later.", status="approved", scheduled_for=datetime.now(timezone.utc) + timedelta(days=1),
        )
        db.add_all([due, pending, future])
        db.commit()
        assert process_due_followups(db) == 1
        db.commit()
        db.refresh(due)
        db.refresh(pending)
        db.refresh(future)
        assert (due.status, pending.status, future.status) == ("sent", "pending_review", "approved")
        msgs = db.scalars(select(FollowUpMessage)).all()
        assert len(msgs) == 1 and msgs[0].status == "sent" and msgs[0].sent_at is not None
        # Already sent: not processed again on the next tick.
        assert process_due_followups(db) == 0

    logs = _logs(env)
    assert len(logs) == 1
    assert (logs[0].direction, logs[0].status, logs[0].body) == ("outbound", "sent", "Time for your check-up.")


def test_scheduler_failure_is_logged_and_not_retried_every_tick(env, monkeypatch):
    monkeypatch.setattr(get_settings(), "fake_sms_force_failure", True)
    with env["Session"]() as db:
        plan = FollowUpPlan(
            organization_id=env["org_id"], patient_id=env["patient_id"], title="Due",
            body="Check-up.", status="approved",
            scheduled_for=datetime.now(timezone.utc) - timedelta(minutes=1),
        )
        db.add(plan)
        db.commit()
        assert process_due_followups(db) == 1
        db.commit()
        db.refresh(plan)
        assert plan.status == "failed"
        assert process_due_followups(db) == 0
    assert [log.status for log in _logs(env)] == ["failed"]


def test_health_check_still_ok(env):
    r = env["client"].get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"
