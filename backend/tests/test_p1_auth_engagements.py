from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.rate_limit import limiter
from app.core.security import create_access_token, decode_token
from app.db.base import Base
from app.db.models import AgentAction, LabOrder, LabPriority, Organization, Patient, ReviewStatus
from app.db.session import SessionLocal, engine
from app.main import create_app
from app.seed_p1 import seed_p1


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


def _patient_token(client, phone="+254700000101", hospital_id="GURA-SYN-0001"):
    return client.post("/auth/patient-token", json={"phone": phone, "hospital_id": hospital_id})


@pytest.fixture(scope="module")
def patient_headers(client) -> dict:
    r = _patient_token(client)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _new_lab_id(mrn="GURA-SYN-0002") -> str:
    with SessionLocal() as db:
        org = db.scalar(select(Organization).where(Organization.slug == "gura-hospital"))
        patient = db.scalar(select(Patient).where(Patient.mrn == mrn))
        lab = LabOrder(
            organization_id=org.id, patient_id=patient.id, test_code="TEST", test_name="SYN test",
            ordered_by="SYN tester", priority=LabPriority.routine, is_synthetic=True,
        )
        db.add(lab)
        db.commit()
        return str(lab.id)


# ---- /auth/patient-token (plan test 3) ----
def test_patient_token_right_pair(client) -> None:
    r = _patient_token(client, phone="0700 000 101")  # local format normalised
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["token_type"] == "bearer" and body["role"] == "patient"
    with SessionLocal() as db:
        patient = db.scalar(select(Patient).where(Patient.mrn == "GURA-SYN-0001"))
    assert body["patient_id"] == str(patient.id)
    claims = decode_token(body["access_token"])
    assert claims["role"] == "patient" and claims["patient_id"] == str(patient.id)
    assert claims["sub"] == str(patient.user_id or patient.id)
    assert claims["org"] == str(patient.organization_id)


@pytest.mark.parametrize(
    "phone,hospital_id",
    [
        ("+254700000102", "GURA-SYN-0001"),  # someone else's phone
        ("+254700000101", "GURA-SYN-0002"),  # someone else's MRN
        ("+254700000101", "GURA-NOPE-0000"),  # unknown MRN
    ],
)
def test_patient_token_wrong_pair_generic_401(client, phone, hospital_id) -> None:
    r = _patient_token(client, phone=phone, hospital_id=hospital_id)
    assert r.status_code == 401
    assert r.json() == {"detail": "Invalid phone number or Hospital ID."}


def test_patient_token_me(client, patient_headers) -> None:
    r = client.get("/auth/me", headers=patient_headers)
    assert r.status_code == 200, r.text
    assert r.json()["role"] == "patient" and r.json()["patient_id"]


def test_patient_token_scoped_lab_status(client, patient_headers) -> None:
    # Query params are ignored: patient 0001 only sees own labs even when asking for 0003.
    r = client.get("/labs/status", params={"hospital_id": "GURA-SYN-0003"}, headers=patient_headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["patient"]["hospital_id"] == "GURA-SYN-0001"
    assert {lab["test_code"] for lab in body["labs"]} == {"CBC", "HBA1C"}
    assert all("notes" not in lab and "patient_id" not in lab for lab in body["labs"])


def test_patient_token_forbidden_on_staff_endpoints(client, patient_headers) -> None:
    lab_id = _new_lab_id()
    for method, path, json in [
        ("get", "/labs/stuck", None),
        ("post", f"/labs/{lab_id}/transition", {"to_status": "sample_collected"}),
        ("get", "/bookings", None),
        ("get", "/referrals/pending", None),
        ("post", "/engagements", {"related_type": "lab", "channel": "sms", "message": "SYN hi"}),
        ("post", f"/engagements/{uuid4()}/approve", {"approve": True}),
        ("get", "/reviews/pending", None),
    ]:
        r = client.request(method.upper(), path, json=json, headers=patient_headers)
        assert r.status_code == 403, (path, r.status_code, r.text)


def test_patient_token_for_deleted_or_forged_patient_401(client) -> None:
    with SessionLocal() as db:
        org = db.scalar(select(Organization).where(Organization.slug == "gura-hospital"))
    ghost = str(uuid4())
    token = create_access_token(
        {"sub": ghost, "org": str(org.id), "role": "patient", "patient_id": ghost, "auth": "patient_token"}
    )
    assert client.get("/labs/status", headers={"Authorization": f"Bearer {token}"}).status_code == 401


# ---- POST /labs/{id}/transition ----
def test_lab_transition_endpoint(client, staff_headers) -> None:
    lab_id = _new_lab_id()
    r = client.post(f"/labs/{lab_id}/transition", json={"to_status": "sample_collected", "reason": "SYN"},
                    headers=staff_headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "sample_collected" and body["status_label"] == "Sample taken"
    assert body["history"][-1]["from_status"] == "ordered"
    assert body["history"][-1]["to_status"] == "sample_collected"
    assert body["history"][-1]["changed_by"].endswith("(staff)")


def test_lab_transition_illegal_409(client, staff_headers) -> None:
    lab_id = _new_lab_id()
    r = client.post(f"/labs/{lab_id}/transition", json={"to_status": "released"}, headers=staff_headers)
    assert r.status_code == 409
    assert "Illegal lab transition" in r.json()["detail"]
    # Nothing changed.
    with SessionLocal() as db:
        assert db.get(LabOrder, UUID(lab_id)).status.value == "ordered"


def test_lab_transition_unknown_and_invalid(client, staff_headers) -> None:
    assert client.post(f"/labs/{uuid4()}/transition", json={"to_status": "in_lab"},
                       headers=staff_headers).status_code == 404
    assert client.post(f"/labs/{_new_lab_id()}/transition", json={"to_status": "bogus"},
                       headers=staff_headers).status_code == 422


# ---- engagements (plan test 6) ----
def _pending_review_ids(client, staff_headers) -> dict:
    items = client.get("/reviews/pending", headers=staff_headers).json()["items"]
    return {i["payload"].get("engagement_id"): i for i in items if i["action_type"] == "outbound_engagement"}


def test_outbound_engagement_pending_approval_and_review_row(client, staff_headers) -> None:
    lab_id = _new_lab_id()  # never add labs to 0001: other tests pin its exact lab set
    r = client.post(
        "/engagements",
        json={"related_type": "lab", "related_id": lab_id, "channel": "sms", "direction": "outbound",
              "message": "SYN: your test is being processed."},
        headers=staff_headers,
    )
    assert r.status_code == 201, r.text
    eng = r.json()
    assert eng["status"] == "pending_approval"
    assert eng["patient_id"] is not None  # inferred from the lab
    assert eng["approved_by"] is None and eng["review_action_id"]
    reviews = _pending_review_ids(client, staff_headers)
    assert eng["id"] in reviews
    assert reviews[eng["id"]]["status"] == "pending_review"

    r = client.post(f"/engagements/{eng['id']}/approve", json={"approve": True}, headers=staff_headers)
    assert r.status_code == 200, r.text
    approved = r.json()
    # Approved -> dispatched immediately through the fake SMS provider (app/messaging).
    assert approved["status"] == "sent"
    assert approved["approved_by"] and approved["approved_at"]
    assert approved["provider"] == "fake" and approved["provider_message_id"].startswith("fake-")
    assert eng["id"] not in _pending_review_ids(client, staff_headers)  # review row resolved too
    with SessionLocal() as db:
        action = db.get(AgentAction, UUID(eng["review_action_id"]))
        assert action.review_status == ReviewStatus.approved

    # Already decided -> 409.
    again = client.post(f"/engagements/{eng['id']}/approve", json={"approve": False}, headers=staff_headers)
    assert again.status_code == 409


def test_engagement_reject(client, staff_headers) -> None:
    r = client.post("/engagements", json={"related_type": "booking", "channel": "whatsapp", "message": "SYN reminder"},
                    headers=staff_headers)
    eng_id = r.json()["id"]
    r = client.post(f"/engagements/{eng_id}/approve", json={"approve": False}, headers=staff_headers)
    assert r.status_code == 200 and r.json()["status"] == "rejected" and r.json()["approved_by"]


def test_engagement_approved_via_reviews_queue(client, staff_headers) -> None:
    r = client.post("/engagements", json={"related_type": "referral", "channel": "call", "message": "SYN call back"},
                    headers=staff_headers)
    eng = r.json()
    r = client.post(f"/reviews/{eng['review_action_id']}/approve", headers=staff_headers)
    assert r.status_code == 200 and r.json()["ok"] is True
    r = client.post(f"/engagements/{eng['id']}/approve", json={"approve": True}, headers=staff_headers)
    assert r.status_code == 409 and "approved" in r.json()["detail"]


def test_inbound_engagement_received_no_review(client, staff_headers) -> None:
    r = client.post(
        "/engagements",
        json={"related_type": "booking", "channel": "sms", "direction": "inbound", "message": "SYN: ok thanks"},
        headers=staff_headers,
    )
    assert r.status_code == 201, r.text
    eng = r.json()
    assert eng["status"] == "received" and "review_action_id" not in eng
    assert eng["id"] not in _pending_review_ids(client, staff_headers)
    r = client.post(f"/engagements/{eng['id']}/approve", json={"approve": True}, headers=staff_headers)
    assert r.status_code == 409


def test_engagement_validation(client, staff_headers) -> None:
    bad = [
        {"related_type": "lab", "channel": "pigeon", "message": "SYN"},
        {"related_type": "other", "channel": "sms", "message": "SYN"},
        {"related_type": "lab", "channel": "sms", "message": "  "},
    ]
    for body in bad:
        assert client.post("/engagements", json=body, headers=staff_headers).status_code == 422
    r = client.post("/engagements", json={"related_type": "lab", "related_id": str(uuid4()), "channel": "sms",
                                          "message": "SYN"}, headers=staff_headers)
    assert r.status_code == 404
    assert client.post(f"/engagements/{uuid4()}/approve", json={"approve": True},
                       headers=staff_headers).status_code == 404
