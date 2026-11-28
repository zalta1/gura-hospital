"""Care Connect AI hooks (docs/hackathon/ai-layer.md "Care Connect"). Offline rules mode only; fictional data."""
from __future__ import annotations

import uuid
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.rate_limit import limiter
from app.db.base import Base
from app.db.models import Organization, Patient, Provider
from app.db.models_care import CareAlert, CareAssignment, CareMessage, WellnessCheck
from app.db.session import SessionLocal, engine
from app.main import create_app
from app.services import care_brief, wellness

TAG = uuid.uuid4().hex[:6]


@pytest.fixture(scope="module")
def world() -> dict:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        org = Organization(slug=f"care-ai-{TAG}", name="Care AI Test Hospital (synthetic)", timezone="Africa/Nairobi")
        db.add(org)
        db.flush()

        def prov(first, last):
            p = Provider(
                organization_id=org.id, slug=f"{first.lower()}-{last.lower()}-{TAG}", first_name=first,
                last_name=f"{last}{TAG}", specialty="Internal Medicine", specialty_slug="internal-medicine",
            )
            db.add(p)
            return p

        doc_a, doc_b = prov("Wanjiru", "Kamau"), prov("Otieno", "Odhiambo")
        db.flush()

        def pat(first, last, n, doc, dob=None):
            p = Patient(
                organization_id=org.id, mrn=f"TCAI-{TAG[:3]}{n}", first_name=first, last_name=last,
                date_of_birth=dob, phone=f"+254700888{n}", preferred_timezone="Africa/Nairobi",
            )
            db.add(p)
            db.flush()
            db.add(CareAssignment(organization_id=org.id, patient_id=p.id, provider_id=doc.id,
                                  visit_reason="Follow-up visit", ward="Ward 4B"))
            return p

        ids = {
            "doc_a": doc_a.id, "doc_b": doc_b.id,
            "p_en": pat("Achieng", "Odera", "01", doc_a).id,
            "p_sw": pat("Zawadi", "Mutua", "02", doc_a).id,
            "p_worse": pat("Kevin", "Njoroge", "03", doc_a).id,
            "p_chat": pat("Grace", "Wairimu", "04", doc_a).id,
            "p_mo1": pat("Mohammed", "Ahmed", "05", doc_a, date(1965, 1, 17)).id,
            "p_mo2": pat("Mohamed", "Ahmed", "06", doc_b, date(1990, 12, 5)).id,
        }
        db.commit()
    return ids


@pytest.fixture(scope="module")
def client(world) -> TestClient:
    return TestClient(create_app())


@pytest.fixture(autouse=True)
def _offline(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setenv("GURA_AI_MODE", "mock")
    limiter._hits.clear()


def _h(r) -> dict:
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _patient(client, pid) -> dict:
    return _h(client.post("/care/patient-session", json={"patient_id": str(pid)}))


def _doctor(client, prov_id) -> dict:
    return _h(client.post("/care/doctor-session", json={"provider_id": str(prov_id)}))


def _alert_for(check_id: str) -> CareAlert | None:
    with SessionLocal() as db:
        return db.scalar(select(CareAlert).where(CareAlert.wellness_check_id == uuid.UUID(check_id)))


# ---------------------------------------------------------------- wellness notes
def test_notes_question_is_optional_text() -> None:
    q = next(q for q in wellness.QUESTIONS if q["id"] == "notes")
    assert q["type"] == "text" and q["text"] and q["text_sw"]
    assert wellness.evaluate_red_flags({"feeling": "better"}) == []  # omitting notes still works
    assert wellness.evaluate_red_flags({"feeling": "better", "notes": "   "}) == []


def test_notes_emergency_english_high_alert(client, world) -> None:
    hp = _patient(client, world["p_en"])
    r = client.post("/care/me/wellness", json={"answers": {
        "feeling": "same", "notes": "Since last night I have difficulty breathing"}}, headers=hp)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["message"] == wellness.PATIENT_THANKS and set(body) == {"check_id", "message"}
    alert = _alert_for(body["check_id"])
    assert alert is not None and alert.severity == "high"
    codes = {f["code"] for f in alert.reasons}
    assert "emergency_breathing" in codes
    label = next(f["label"] for f in alert.reasons if f["code"] == "emergency_breathing")
    assert label == "Free-text mentions: difficulty breathing"
    msgs = client.get("/care/me/messages", headers=hp).json()
    assert msgs[-1]["kind"] == "wellness" and "difficulty breathing" in msgs[-1]["body"]
    assert "safety_flags" not in msgs[-1]


def test_notes_emergency_swahili_high_alert(client, world) -> None:
    hp = _patient(client, world["p_sw"])
    r = client.post("/care/me/wellness", json={"answers": {"notes": "Siwezi kupumua vizuri leo"}}, headers=hp)
    assert r.status_code == 200, r.text
    alert = _alert_for(r.json()["check_id"])
    assert alert is not None and alert.severity == "high"
    assert any(f["code"] == "emergency_breathing" for f in alert.reasons)


def test_notes_worse_medium_alert(client, world) -> None:
    hp = _patient(client, world["p_worse"])
    r = client.post("/care/me/wellness", json={"answers": {
        "feeling": "same", "pain": 2, "notes": "I feel worse than yesterday"}}, headers=hp)
    assert r.status_code == 200, r.text
    assert r.json()["message"] == wellness.PATIENT_THANKS
    alert = _alert_for(r.json()["check_id"])
    assert alert is not None and alert.severity == "medium"
    assert [f["code"] for f in alert.reasons] == ["checkin_worse"]
    with SessionLocal() as db:
        n = db.scalar(select(CareAlert.id).where(CareAlert.patient_id == world["p_worse"]).limit(2))
        assert n is not None
        assert len(db.scalars(select(CareAlert).where(CareAlert.patient_id == world["p_worse"])).all()) == 1


# ---------------------------------------------------------------- chat safety flags
def test_chat_safety_flags_doctor_only_no_alert(client, world) -> None:
    hp, hd = _patient(client, world["p_chat"]), _doctor(client, world["doc_a"])
    sent = client.post("/care/me/messages", json={"body": "Daktari, I can't breathe properly"}, headers=hp)
    assert sent.status_code == 200 and "safety_flags" not in sent.json()
    for m in client.get("/care/me/messages", headers=hp).json():
        assert "safety_flags" not in m
    detail = client.get(f"/care/doctor/patients/{world['p_chat']}", headers=hd).json()
    flagged = [m for m in detail["messages"] if m["safety_flags"]]
    assert len(flagged) == 1 and flagged[0]["safety_flags"] == ["breathing"]
    row = next(r for r in client.get("/care/doctor/patients", headers=hd).json() if r["patient_id"] == str(world["p_chat"]))
    assert row["chat_safety_flag"] is True
    others = [r for r in client.get("/care/doctor/patients", headers=hd).json() if r["patient_id"] == str(world["p_mo1"])]
    assert others and others[0]["chat_safety_flag"] is False
    with SessionLocal() as db:
        assert db.scalars(select(CareAlert).where(CareAlert.patient_id == world["p_chat"])).all() == []
        assert db.scalars(select(WellnessCheck).where(WellnessCheck.patient_id == world["p_chat"])).all() == []

    # AI draft switches to the urgent template
    d = client.post(f"/care/doctor/patients/{world['p_chat']}/ai-draft", headers=hd)
    assert d.status_code == 200, d.text
    assert "come in" in d.json()["body"] and "care team will call" in d.json()["body"]
    assert d.json()["status"] == "draft"
    with SessionLocal() as db:
        assert db.scalars(select(CareAlert).where(CareAlert.patient_id == world["p_chat"])).all() == []
        assert db.scalar(select(CareMessage).where(CareMessage.id == uuid.UUID(d.json()["id"]))).kind == "ai_draft"


# ---------------------------------------------------------------- clinician brief
def test_name_normalisation() -> None:
    assert care_brief.normalize_name("Mohammed Ahmed") == care_brief.normalize_name("Mohamed Ahmed")
    assert care_brief.normalize_name("Muhammad  Ahméd!") == "mohamed ahmed"
    assert care_brief.names_match("Mohammad Ahmed", "Mohamed Ahmed")
    assert not care_brief.names_match("Achieng Odera", "Grace Wairimu")


def test_brief_namesake_warning(client, world) -> None:
    hd = _doctor(client, world["doc_a"])
    r = client.get(f"/care/doctor/patients/{world['p_mo1']}/brief", headers=hd)
    assert r.status_code == 200, r.text
    b = r.json()
    assert b["mode"] == "rules" and b["namesakes"] == 1
    ns = b["namesake_patients"][0]
    assert ns["patient_id"] == str(world["p_mo2"]) and ns["name"] == "Mohamed Ahmed" and ns["ward"] == "Ward 4B"
    assert ns["doctor_name"].startswith("Dr. Otieno")
    assert "WARNING" in b["brief"] and "DOB 1965-01-17" in b["brief"] and f"TCAI-{TAG[:3]}05" in b["brief"]
    assert b["brief"].rstrip().endswith("verify before acting.")
    assert b["generated_at"]
    # the other half of the pair, seen by its own doctor
    b2 = client.get(f"/care/doctor/patients/{world['p_mo2']}/brief", headers=_doctor(client, world["doc_b"])).json()
    assert b2["namesakes"] == 1 and b2["namesake_patients"][0]["patient_id"] == str(world["p_mo1"])
    # no namesake -> no warning
    b3 = client.get(f"/care/doctor/patients/{world['p_en']}/brief", headers=hd).json()
    assert b3["namesakes"] == 0 and "WARNING" not in b3["brief"]


def test_brief_404_for_unassigned_doctor_and_patient(client, world) -> None:
    hd_b = _doctor(client, world["doc_b"])
    assert client.get(f"/care/doctor/patients/{world['p_mo1']}/brief", headers=hd_b).status_code == 404
    assert client.get(f"/care/doctor/patients/{uuid.uuid4()}/brief", headers=hd_b).status_code == 404
    hp = _patient(client, world["p_mo1"])
    assert client.get(f"/care/doctor/patients/{world['p_mo1']}/brief", headers=hp).status_code == 403


def test_seeded_pair_namesakes() -> None:
    from app.seed import seed
    from app.seed_care import seed_care

    seed()
    seed_care()
    with SessionLocal() as db:
        for mrn in ("GH-20007", "GH-20008"):
            p = db.scalar(select(Patient).where(Patient.mrn == mrn))
            a = db.scalar(select(CareAssignment).where(CareAssignment.patient_id == p.id))
            assert care_brief.build_brief(db, p, a)["namesakes"] == 1, mrn
