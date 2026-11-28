"""Gura Care Track B API (fictional data, simulated channels only)."""
import pytest
from fastapi.testclient import TestClient

from app.core.rate_limit import limiter
from app.db.base import Base
from app.db.session import engine
from app.main import create_app
from app.seed_p1 import seed_p1
from app.seed_trackb import seed_trackb


@pytest.fixture(scope="module")
def client() -> TestClient:
    Base.metadata.create_all(bind=engine)
    seed_p1()
    seed_trackb(reset=True)
    limiter._hits.clear()
    return TestClient(create_app())


@pytest.fixture(scope="module")
def staff(client) -> dict:
    r = client.post("/auth/demo-login", json={"persona": "staff"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture(autouse=True)
def _no_rate_limit():
    limiter._hits.clear()


def test_requires_staff(client) -> None:
    assert client.get("/trackb/dashboard").status_code == 401
    r = client.post("/auth/patient-token", json={"phone": "+254700000101", "hospital_id": "GURA-SYN-0001"})
    assert r.status_code == 200, r.text
    patient = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert client.get("/trackb/dashboard", headers=patient).status_code == 403


def test_seed_is_idempotent() -> None:
    assert seed_trackb() is False


def test_dashboard_shape(client, staff) -> None:
    r = client.get("/trackb/dashboard", headers=staff)
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body["kpis"]) == {"activeJourneys", "messagesSent", "patientReplies", "responseRate", "openAlerts"}
    assert body["kpis"]["activeJourneys"] > 0
    assert len(body["trend"]) == 14
    item = body["recentJourneys"][0]
    assert {"patient", "nextStep", "pendingDrafts", "patientId", "lastContactAt"} <= set(item)
    assert {"displayName", "ref", "consent"} <= set(item["patient"])


def test_journeys_list_filter_and_detail(client, staff) -> None:
    r = client.get("/trackb/journeys", params={"status": "active", "type": "discharge"}, headers=staff)
    assert r.status_code == 200
    items = r.json()
    assert items and all(j["status"] == "active" and j["type"] == "discharge" for j in items)
    d = client.get("/trackb/journeys/tb-jrn-01", headers=staff).json()
    assert d["journey"]["id"] == "tb-jrn-01"
    assert d["steps"] and d["messages"]
    # Template messages are rendered server-side with the patient's first name.
    assert "Gura Hospital" in d["messages"][0]["body"]
    assert client.get("/trackb/journeys/nope", headers=staff).status_code == 404


def test_staff_message_and_draft_flow(client, staff) -> None:
    r = client.post("/trackb/journeys/tb-jrn-01/messages", json={"body": "Hello from the ward team"}, headers=staff)
    assert r.status_code == 200, r.text
    assert r.json()["author"] == "staff" and r.json()["status"] == "sent"
    assert client.post("/trackb/journeys/tb-jrn-01/messages", json={"body": "  "}, headers=staff).status_code == 400

    # Free-form question -> staff-reviewed draft, never auto-sent.
    res = client.post("/trackb/simulator/journeys/tb-jrn-01/reply",
                      json={"body": "Can I take ibuprofen with my tablets?"}, headers=staff).json()
    assert res["draft"]["status"] == "draft" and res["autoReply"] is None
    draft_id = res["draft"]["id"]
    ok = client.post(f"/trackb/messages/{draft_id}/approve", json={"body": "A nurse will call you today."}, headers=staff)
    assert ok.status_code == 200 and ok.json()["status"] == "sent"
    again = client.post(f"/trackb/messages/{draft_id}/approve", json={"body": "x"}, headers=staff)
    assert again.status_code == 409

    res2 = client.post("/trackb/simulator/journeys/tb-jrn-01/reply", json={"body": "what time?"}, headers=staff).json()
    rj = client.post(f"/trackb/messages/{res2['draft']['id']}/reject", headers=staff)
    assert rj.status_code == 200
    d = client.get("/trackb/journeys/tb-jrn-01", headers=staff).json()
    assert any(m["id"] == res2["draft"]["id"] and m["status"] == "rejected" for m in d["messages"])


def test_emergency_reply_raises_alert_and_pauses(client, staff) -> None:
    res = client.post("/trackb/simulator/journeys/tb-jrn-02/reply",
                      json={"body": "I have chest pain"}, headers=staff).json()
    assert res["alert"]["severity"] == "emergency"
    assert "911" in res["autoReply"]["body"]
    d = client.get("/trackb/journeys/tb-jrn-02", headers=staff).json()
    assert d["journey"]["status"] == "paused"

    alert_id = res["alert"]["id"]
    alerts = client.get("/trackb/alerts", headers=staff).json()
    assert alerts[0]["status"] == "open" and alerts[0]["severity"] == "emergency"
    assert client.post(f"/trackb/alerts/{alert_id}/acknowledge", headers=staff).status_code == 200
    assert client.post(f"/trackb/alerts/{alert_id}/notes", json={"body": "Called patient"}, headers=staff).status_code == 200
    assert client.post(f"/trackb/alerts/{alert_id}/assign", json={"assignee": "Nurse SYN"}, headers=staff).status_code == 200
    assert client.post(f"/trackb/alerts/{alert_id}/resolve", headers=staff).status_code == 200
    a = next(x for x in client.get("/trackb/alerts", headers=staff).json() if x["id"] == alert_id)
    assert a["status"] == "resolved" and a["notes"][0]["body"] == "Called patient" and a["assignedTo"] == "Nurse SYN"
    assert a["sourceMessage"]["redFlag"] is True


def test_stop_withdraws_consent_and_blocks(client, staff) -> None:
    client.post("/trackb/simulator/journeys/tb-jrn-01/reply", json={"body": "STOP"}, headers=staff)
    d = client.get("/trackb/journeys/tb-jrn-01", headers=staff).json()
    assert d["journey"]["status"] == "stopped" and d["patient"]["consent"] == "withdrawn"
    r = client.post("/trackb/journeys/tb-jrn-01/messages", json={"body": "hi"}, headers=staff)
    assert r.status_code == 400


def test_camps_create_checkin_outreach(client, staff) -> None:
    camps = client.get("/trackb/camps", headers=staff).json()
    assert camps and {"attendeeCount", "flaggedCount", "bookedCount"} <= set(camps[0])

    c = client.post("/trackb/camps", json={"name": "SYN Camp", "code": "syn-1", "location": "Synthetic Hall",
                                            "heldOn": "2026-11-28"}, headers=staff)
    assert c.status_code == 200, c.text
    camp = c.json()
    assert camp["code"] == "SYN-1"
    dup = client.post("/trackb/camps", json={"name": "x", "code": "SYN-1", "location": "y", "heldOn": "2026-11-28"},
                      headers=staff)
    assert dup.status_code == 409

    base = {"phone": "+254700999001", "language": "sw", "systolic": 150, "diastolic": 95, "glucose": 100}
    a1 = client.post(f"/trackb/camps/{camp['id']}/attendees", json={**base, "displayName": "Asha Synthetic",
                                                                      "consent": True}, headers=staff).json()
    assert a1["riskFlags"][0]["code"] == "bp" and a1["outreachStatus"] == "not_started"
    a2 = client.post(f"/trackb/camps/{camp['id']}/attendees", json={**base, "displayName": "Juma Synthetic",
                                                                      "consent": False}, headers=staff).json()
    assert a2["outreachStatus"] == "no_consent"

    started = client.post(f"/trackb/camps/{camp['id']}/start-outreach", headers=staff).json()
    assert started == {"started": 1, "skippedNoConsent": 1}
    detail = client.get(f"/trackb/camps/{camp['id']}", headers=staff).json()
    reached = next(a for a in detail["attendees"] if a["id"] == a1["id"])
    assert reached["outreachStatus"] == "reached" and reached["journeyId"]
    assert reached["patient"]["displayName"] == "Asha Synthetic"

    funnel = client.get(f"/trackb/camps/{camp['id']}/funnel", headers=staff).json()
    assert funnel["attended"] == 2 and funnel["consented"] == 1 and funnel["reached"] == 1
    calls = client.get(f"/trackb/camps/{camp['id']}/call-list", headers=staff).json()
    assert calls[0]["attendeeId"] == a1["id"]
    r = client.post(f"/trackb/attendees/{a1['id']}/call-outcome", json={"outcome": "booked"}, headers=staff)
    assert r.status_code == 200
    assert client.get(f"/trackb/camps/{camp['id']}/funnel", headers=staff).json()["booked"] == 1


def test_discharge_journey_and_simulator(client, staff) -> None:
    eligible = client.get("/trackb/appointments/eligible", headers=staff).json()
    free = next((a for a in eligible if a["existingJourneyId"] is None and a["patient"]["consent"] == "given"), None)
    if free:
        j = client.post(f"/trackb/appointments/{free['id']}/start-journey", headers=staff)
        assert j.status_code == 200, j.text
        jid = j.json()["id"]
        assert client.post(f"/trackb/appointments/{free['id']}/start-journey", headers=staff).status_code == 409
        step = client.post(f"/trackb/simulator/journeys/{jid}/send-next", headers=staff)
        assert step.status_code == 200 and step.json()["status"] == "sent"
        kp = client.post(f"/trackb/simulator/journeys/{jid}/keypad", json={"digit": "2"}, headers=staff).json()
        assert kp["alert"]["severity"] == "medium"
        assert client.post(f"/trackb/journeys/{jid}/pause", headers=staff).status_code == 200
        assert client.post(f"/trackb/journeys/{jid}/resume", headers=staff).status_code == 200
        assert client.post(f"/trackb/journeys/{jid}/stop", json={"reason": "test"}, headers=staff).status_code == 200
    assert "sent" in client.post("/trackb/simulator/run-due", headers=staff).json()


def test_reset_demo(client, staff) -> None:
    assert client.post("/trackb/reset-demo", headers=staff).status_code == 200
    d = client.get("/trackb/journeys/tb-jrn-01", headers=staff).json()
    assert d["journey"]["status"] == "active" and d["patient"]["consent"] == "given"
