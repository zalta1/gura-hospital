"""Care Connect API (docs/hackathon/care-contract.md). Self-contained fixtures: fictional data only."""
from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.api.routes import care as care_routes
from app.core.rate_limit import limiter
from app.core.security import create_access_token, decode_token
from app.db.base import Base
from app.db.models import Organization, Patient, Provider, Role, User, UserRole
from app.db.models_care import CareAlert, CareAssignment, CareMessage, WellnessCheck
from app.db.session import SessionLocal, engine
from app.main import create_app
from app.services import ai, wellness

TAG = uuid.uuid4().hex[:6]


@pytest.fixture(scope="module")
def world() -> dict:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        org = Organization(slug=f"care-test-{TAG}", name="Care Test Hospital (synthetic)", timezone="Africa/Nairobi")
        db.add(org)
        db.flush()

        def prov(first, last, spec):
            p = Provider(
                organization_id=org.id, slug=f"{first.lower()}-{last.lower()}-{TAG}", first_name=first,
                last_name=f"{last}{TAG}", specialty=spec, specialty_slug=spec.lower().replace(" ", "-"),
            )
            db.add(p)
            return p

        doc_a = prov("Wanjiru", "Kamau", "Internal Medicine")
        doc_b = prov("Otieno", "Odhiambo", "Paediatrics")
        db.flush()

        def pat(first, last, mrn, doc, reason):
            p = Patient(
                organization_id=org.id, mrn=mrn, first_name=first, last_name=last,
                phone="+254700999" + mrn[-3:], preferred_timezone="Africa/Nairobi",
            )
            db.add(p)
            db.flush()
            db.add(CareAssignment(
                organization_id=org.id, patient_id=p.id, provider_id=doc.id, visit_reason=reason, ward="Ward 3",
            ))
            return p

        # TCA- prefix: must not collide with seed_care's GH-2xxxx MRNs (tests share one DB).
        p1 = pat("Achieng", "Njeri", f"TCA-{TAG[:3]}01", doc_a, "BP review")
        p2 = pat("Mohammed", "Ahmed", f"TCA-{TAG[:3]}02", doc_a, "Post-discharge follow-up")
        p3 = pat("Mohamed", "Ahmed", f"TCA-{TAG[:3]}03", doc_b, "Child growth check")

        staff = User(organization_id=org.id, email=f"staff-{TAG}@gura.example", password_hash="x", full_name="Staff SYN")
        db.add(staff)
        db.flush()
        db.add(UserRole(organization_id=org.id, user_id=staff.id, role=Role.staff))
        db.commit()
        ids = dict(
            org=org.id, doc_a=doc_a.id, doc_b=doc_b.id, p1=p1.id, p2=p2.id, p3=p3.id, staff=staff.id,
        )
    return ids


@pytest.fixture(scope="module")
def client(world) -> TestClient:
    return TestClient(create_app())


@pytest.fixture(autouse=True)
def _no_claude_no_limits(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    limiter._hits.clear()


def _h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _patient(client, pid) -> dict:
    r = client.post("/care/patient-session", json={"patient_id": str(pid)})
    assert r.status_code == 200, r.text
    return _h(r.json()["access_token"])


def _doctor(client, prov_id) -> dict:
    r = client.post("/care/doctor-session", json={"provider_id": str(prov_id)})
    assert r.status_code == 200, r.text
    return _h(r.json()["access_token"])


def _staff(world) -> dict:
    return _h(create_access_token({
        "sub": str(world["staff"]), "org": str(world["org"]), "role": "staff", "patient_id": None, "provider_id": None,
    }))


# ---------------------------------------------------------------- pure wellness rules
def test_wellness_rules() -> None:
    assert wellness.evaluate_red_flags({"feeling": "better", "pain": 2, "fever": "no", "medicines": "yes"}) == []
    high = wellness.evaluate_red_flags({"breathing": "yes", "pain": 3})
    assert [f["code"] for f in high] == ["breathing"] and wellness.max_severity(high) == "high"
    assert wellness.max_severity(wellness.evaluate_red_flags({"pain": 8})) == "high"
    assert wellness.max_severity(wellness.evaluate_red_flags({"pain": 6})) == "medium"
    assert wellness.max_severity(wellness.evaluate_red_flags({"pain": 7})) == "medium"
    assert wellness.evaluate_red_flags({"pain": 5}) == []
    med = wellness.evaluate_red_flags({"fever": "yes", "feeling": "worse", "medicines": "no"})
    assert {f["code"] for f in med} == {"fever", "feeling_worse", "medicines_missed"}
    assert wellness.max_severity(med) == "medium"
    mixed = wellness.evaluate_red_flags({"fever": True, "chest_pain": "yes", "fainting": "ndiyo"})
    assert wellness.max_severity(mixed) == "high" and len(mixed) == 3
    assert all(q["text_sw"] for q in wellness.QUESTIONS)
    assert [q["id"] for q in wellness.QUESTIONS] == [
        "feeling", "pain", "fever", "breathing", "chest_pain", "fainting", "medicines", "notes"]


def test_ai_draft_fallback_language_and_flags() -> None:
    en, src = ai.draft_doctor_reply("Achieng Njeri", [{"sender": "patient", "body": "I am feeling a bit tired"}])
    assert src == "fallback" and en.startswith("Hello Achieng") and not ai.contains_diagnosis_language(en)
    sw, _ = ai.draft_doctor_reply("Achieng Njeri", [{"sender": "patient", "body": "Habari daktari, nina homa kidogo leo"}])
    assert sw.startswith("Habari Achieng")
    flagged, src = ai.draft_doctor_reply(
        "Achieng Njeri", [], {"answers": {"breathing": "yes"}, "red_flags": [{"code": "breathing"}]})
    assert "come in" in flagged and "care team will call" in flagged and src == "fallback"
    assert not ai.contains_diagnosis_language(flagged)
    # deterministic
    assert ai.draft_doctor_reply("Achieng Njeri", [])[0] == ai.draft_doctor_reply("Achieng Njeri", [])[0]


# ---------------------------------------------------------------- demo pickers & sessions
def test_demo_lists(client, world) -> None:
    pts = client.get("/care/demo-patients")
    assert pts.status_code == 200
    mine = {p["patient_id"]: p for p in pts.json() if p["patient_id"] in {str(world[k]) for k in ("p1", "p2", "p3")}}
    assert len(mine) == 3
    p1 = mine[str(world["p1"])]
    assert p1["name"] == "Achieng Njeri" and p1["doctor_name"].startswith("Dr. Wanjiru")
    assert p1["visit_reason"] == "BP review" and p1["ward"] == "Ward 3"

    docs = {d["provider_id"]: d for d in client.get("/care/demo-doctors").json()}
    assert docs[str(world["doc_a"])]["patient_count"] == 2
    assert docs[str(world["doc_b"])]["patient_count"] == 1


def test_sessions_and_claims(client, world) -> None:
    r = client.post("/care/patient-session", json={"patient_id": str(world["p1"])})
    body = r.json()
    assert body["role"] == "patient" and body["token_type"] == "bearer" and body["patient_id"] == str(world["p1"])
    assert decode_token(body["access_token"])["patient_id"] == str(world["p1"])

    r = client.post("/care/doctor-session", json={"provider_id": str(world["doc_a"])})
    body = r.json()
    assert r.status_code == 200 and body["role"] == "physician" and body["name"].startswith("Dr. Wanjiru")
    claims = decode_token(body["access_token"])
    assert claims["provider_id"] == str(world["doc_a"]) and claims["role"] == "physician"
    with SessionLocal() as db:
        prov = db.get(Provider, world["doc_a"])
        assert prov.user_id is not None and str(prov.user_id) == claims["sub"]
        assert db.scalar(select(UserRole).where(UserRole.user_id == prov.user_id)).role == Role.physician
    # idempotent: second session reuses the same user
    again = decode_token(client.post("/care/doctor-session", json={"provider_id": str(world["doc_a"])}).json()["access_token"])
    assert again["sub"] == claims["sub"]

    assert client.post("/care/patient-session", json={"patient_id": str(uuid.uuid4())}).status_code == 404
    assert client.post("/care/doctor-session", json={"provider_id": str(uuid.uuid4())}).status_code == 404


def test_demo_gate_403_outside_dev(client, world, monkeypatch) -> None:
    monkeypatch.setattr(
        care_routes, "get_settings", lambda: SimpleNamespace(allow_demo_login=True, environment="production"))
    assert client.get("/care/demo-patients").status_code == 403
    assert client.get("/care/demo-doctors").status_code == 403
    assert client.post("/care/patient-session", json={"patient_id": str(world["p1"])}).status_code == 403
    assert client.post("/care/doctor-session", json={"provider_id": str(world["doc_a"])}).status_code == 403
    monkeypatch.setattr(
        care_routes, "get_settings", lambda: SimpleNamespace(allow_demo_login=False, environment="local"))
    assert client.get("/care/demo-patients").status_code == 403


# ---------------------------------------------------------------- authz
def test_patient_only_sees_own_data(client, world) -> None:
    h1 = _patient(client, world["p1"])
    me = client.get("/care/me", headers=h1).json()
    assert me["patient"]["id"] == str(world["p1"]) and me["doctor"]["provider_id"] == str(world["doc_a"])
    assert me["visit_reason"] == "BP review"
    # no patient-id parameter exists on patient endpoints; doctor endpoints are closed to patients
    assert client.get(f"/care/doctor/patients/{world['p2']}", headers=h1).status_code == 403
    assert client.get("/care/doctor/patients", headers=h1).status_code == 403
    assert client.get("/care/doctor/alerts", headers=h1).status_code == 403
    client.post("/care/me/messages", json={"body": "Private note from patient 2"}, headers=_patient(client, world["p2"]))
    bodies = [m["body"] for m in client.get("/care/me/messages", headers=h1).json()]
    assert "Private note from patient 2" not in bodies
    assert client.get("/care/me").status_code == 401


def test_doctor_cannot_read_unassigned_patient(client, world) -> None:
    ha = _doctor(client, world["doc_a"])
    assert client.get(f"/care/doctor/patients/{world['p3']}", headers=ha).status_code == 404
    assert client.post(f"/care/doctor/patients/{world['p3']}/messages", json={"body": "hi"}, headers=ha).status_code == 404
    assert client.post(f"/care/doctor/patients/{world['p3']}/ai-draft", headers=ha).status_code == 404
    listed = {r["patient_id"] for r in client.get("/care/doctor/patients", headers=ha).json()}
    assert listed == {str(world["p1"]), str(world["p2"])}
    # patient endpoints are closed to doctors
    assert client.get("/care/me", headers=ha).status_code == 403
    # staff sees every patient in the org
    staff_listed = {r["patient_id"] for r in client.get("/care/doctor/patients", headers=_staff(world)).json()}
    assert staff_listed == {str(world[k]) for k in ("p1", "p2", "p3")}
    assert client.get(f"/care/doctor/patients/{world['p3']}", headers=_staff(world)).status_code == 200


# ---------------------------------------------------------------- chat & drafts
def test_chat_round_trip(client, world) -> None:
    hp, hd = _patient(client, world["p1"]), _doctor(client, world["doc_a"])
    r = client.post("/care/me/messages", json={"body": "Hello doctor, my BP readings at home look steady."}, headers=hp)
    assert r.status_code == 200
    m = r.json()
    assert m["sender"] == "patient" and m["kind"] == "chat" and m["status"] == "sent"

    row = next(x for x in client.get("/care/doctor/patients", headers=hd).json() if x["patient_id"] == str(world["p1"]))
    assert row["unread"] >= 1 and row["last_message"].startswith("Hello doctor")
    detail = client.get(f"/care/doctor/patients/{world['p1']}", headers=hd).json()
    assert any(x["id"] == m["id"] for x in detail["messages"])
    row = next(x for x in client.get("/care/doctor/patients", headers=hd).json() if x["patient_id"] == str(world["p1"]))
    assert row["unread"] == 0

    r = client.post(f"/care/doctor/patients/{world['p1']}/messages", json={"body": "Great, keep it up."}, headers=hd)
    assert r.status_code == 200 and r.json()["sender"] == "doctor" and r.json()["status"] == "sent"
    msgs = client.get("/care/me/messages", headers=hp).json()
    assert [x["body"] for x in msgs][-2:] == ["Hello doctor, my BP readings at home look steady.", "Great, keep it up."]


def test_ai_draft_approve_with_edit(client, world) -> None:
    hp, hd = _patient(client, world["p2"]), _doctor(client, world["doc_a"])
    client.post("/care/me/messages", json={"body": "Habari daktari, najisikia vizuri leo"}, headers=hp)
    r = client.post(f"/care/doctor/patients/{world['p2']}/ai-draft", headers=hd)
    assert r.status_code == 200, r.text
    draft = r.json()
    assert draft["status"] == "draft" and draft["kind"] == "ai_draft" and draft["body"].startswith("Habari Mohammed")

    # hidden from patient while draft
    assert draft["id"] not in {x["id"] for x in client.get("/care/me/messages", headers=hp).json()}
    # visible to doctor
    assert draft["id"] in {x["id"] for x in client.get(f"/care/doctor/patients/{world['p2']}", headers=hd).json()["messages"]}

    edited = "Habari Mohammed, asante. Endelea hivyo, tutaonana kliniki."
    r = client.post(f"/care/doctor/messages/{draft['id']}/approve", json={"body": edited}, headers=hd)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "sent" and out["body"] == edited and out["approved_by"].startswith("Dr. Wanjiru")
    seen = {x["id"]: x for x in client.get("/care/me/messages", headers=hp).json()}
    assert seen[draft["id"]]["body"] == edited
    # cannot approve twice
    assert client.post(f"/care/doctor/messages/{draft['id']}/approve", headers=hd).status_code == 409


def test_ai_draft_approve_without_body_and_reject(client, world) -> None:
    hp, hd = _patient(client, world["p1"]), _doctor(client, world["doc_a"])
    d1 = client.post(f"/care/doctor/patients/{world['p1']}/ai-draft", headers=hd).json()
    r = client.post(f"/care/doctor/messages/{d1['id']}/approve", headers=hd)
    assert r.status_code == 200 and r.json()["body"] == d1["body"] and r.json()["status"] == "sent"

    d2 = client.post(f"/care/doctor/patients/{world['p1']}/ai-draft", headers=hd).json()
    r = client.post(f"/care/doctor/messages/{d2['id']}/reject", headers=hd)
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    assert d2["id"] not in {x["id"] for x in client.get("/care/me/messages", headers=hp).json()}
    # other doctor cannot touch this doctor's drafts
    d3 = client.post(f"/care/doctor/patients/{world['p1']}/ai-draft", headers=hd).json()
    hb = _doctor(client, world["doc_b"])
    assert client.post(f"/care/doctor/messages/{d3['id']}/approve", headers=hb).status_code == 404
    assert client.post(f"/care/doctor/messages/{d3['id']}/reject", headers=hb).status_code == 404


# ---------------------------------------------------------------- wellness & alerts
def test_wellness_questions(client) -> None:
    qs = client.get("/care/wellness/questions").json()
    assert {q["id"] for q in qs} == set(wellness.QUESTION_IDS)
    assert all(q["text_sw"] and q["type"] in ("choice", "scale", "yesno", "text") for q in qs)


def test_wellness_without_flags(client, world) -> None:
    hp = _patient(client, world["p3"])
    r = client.post("/care/me/wellness", json={"answers": {
        "feeling": "better", "pain": 1, "fever": "no", "breathing": "no", "chest_pain": "no",
        "fainting": "no", "medicines": "yes"}}, headers=hp)
    assert r.status_code == 200, r.text
    with SessionLocal() as db:
        check = db.get(WellnessCheck, uuid.UUID(r.json()["check_id"]))
        assert check.red_flags == []
        assert db.scalar(select(CareAlert).where(CareAlert.wellness_check_id == check.id)) is None
    msgs = client.get("/care/me/messages", headers=hp).json()
    assert msgs[-1]["kind"] == "wellness" and msgs[-1]["sender"] == "patient"
    assert client.post("/care/me/wellness", json={"answers": {"nope": 1}}, headers=hp).status_code == 422


def test_wellness_with_red_flags_alert_doctor_only(client, world) -> None:
    hp, hd = _patient(client, world["p1"]), _doctor(client, world["doc_a"])
    r = client.post("/care/me/wellness", json={"answers": {
        "feeling": "worse", "pain": 9, "fever": "yes", "breathing": "yes", "chest_pain": "no",
        "fainting": "no", "medicines": "yes"}}, headers=hp)
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"check_id", "message"} and body["message"].startswith("Thanks")
    text = r.text.lower()
    for word in ("red", "flag", "emergency", "alert", "severity", "high"):
        assert word not in text
    # patient-visible wellness summary never mentions flags either
    summary = client.get("/care/me/messages", headers=hp).json()[-1]
    assert summary["kind"] == "wellness" and "flag" not in summary["body"].lower()
    assert "emergency" not in summary["body"].lower()

    with SessionLocal() as db:
        alerts = db.scalars(select(CareAlert).where(CareAlert.wellness_check_id == uuid.UUID(body["check_id"]))).all()
    assert len(alerts) == 1 and alerts[0].severity == "high"

    open_alerts = client.get("/care/doctor/alerts", params={"status": "open"}, headers=hd).json()
    a = next(x for x in open_alerts if x["wellness_check_id"] == body["check_id"])
    assert a["patient_name"] == "Achieng Njeri" and a["severity"] == "high" and a["status"] == "open"
    codes = {x["code"] for x in a["reasons"]}
    assert {"breathing", "pain_severe", "fever", "feeling_worse"} <= codes
    # other doctor doesn't see it
    hb = _doctor(client, world["doc_b"])
    assert body["check_id"] not in {x["wellness_check_id"] for x in client.get("/care/doctor/alerts", headers=hb).json()}
    assert client.post(f"/care/doctor/alerts/{a['id']}/acknowledge", headers=hb).status_code == 404

    # doctor list puts the flagged patient first
    rows = client.get("/care/doctor/patients", headers=hd).json()
    assert rows[0]["patient_id"] == str(world["p1"]) and rows[0]["max_severity"] == "high"
    assert rows[0]["open_alerts"] >= 1

    # AI draft with open alert asks patient to come in
    d = client.post(f"/care/doctor/patients/{world['p1']}/ai-draft", headers=hd).json()
    assert "come in" in d["body"] and "care team will call" in d["body"]

    # acknowledge then resolve
    r = client.post(f"/care/doctor/alerts/{a['id']}/acknowledge", headers=hd)
    assert r.status_code == 200 and r.json()["status"] == "acknowledged"
    assert a["id"] not in {x["id"] for x in client.get("/care/doctor/alerts", headers=hd).json()}
    r = client.post(f"/care/doctor/alerts/{a['id']}/resolve", headers=hd)
    assert r.status_code == 200 and r.json()["status"] == "resolved"
    resolved = client.get("/care/doctor/alerts", params={"status": "resolved"}, headers=hd).json()
    assert a["id"] in {x["id"] for x in resolved}
    assert client.post(f"/care/doctor/alerts/{a['id']}/acknowledge", headers=hd).status_code == 409
    with SessionLocal() as db:
        assert db.get(CareAlert, uuid.UUID(a["id"])).acknowledged_by.startswith("Dr. Wanjiru")


def test_wellness_medium_severity(client, world) -> None:
    hp = _patient(client, world["p2"])
    r = client.post("/care/me/wellness", json={"answers": {"pain": 6, "medicines": "no"}}, headers=hp)
    with SessionLocal() as db:
        alert = db.scalar(select(CareAlert).where(CareAlert.wellness_check_id == uuid.UUID(r.json()["check_id"])))
        assert alert.severity == "medium" and alert.status == "open"
        assert {x["code"] for x in alert.reasons} == {"pain_moderate", "medicines_missed"}
        n = db.query(CareMessage).filter(CareMessage.patient_id == world["p2"], CareMessage.kind == "wellness").count()
        assert n == 1
