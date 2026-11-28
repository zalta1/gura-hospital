from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core.rate_limit import limiter
from app.db.base import Base
from app.db.session import engine
from app.main import create_app
from app.seed_p1 import seed_p1
from app.services.actor import nairobi_today
from app.services.phone import normalize_phone, validated_phone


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
def patient_headers(client) -> dict:
    r = client.post("/auth/patient-token", json={"phone": "0700 000 103", "hospital_id": "GURA-SYN-0003"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _booking(**overrides) -> dict:
    body = {
        "patient_name": "SYN Test Patient",
        "phone": "0712 345 678",
        "department": "Ophthalmology",
        "preferred_date": (nairobi_today() + timedelta(days=2)).isoformat(),
        "preferred_time_window": "morning",
        "reason": "SYN follow-up visit",
        "source": "web",
    }
    body.update(overrides)
    return body


# ---- phone helper ----
@pytest.mark.parametrize(
    "raw,expected",
    [("0712 345 678", "+254712345678"), ("254712345678", "+254712345678"),
     ("+254 712-345-678", "+254712345678"), ("0110 000 000", "+254110000000"), ("+447911123456", "+447911123456")],
)
def test_phone_normalisation(raw, expected) -> None:
    assert normalize_phone(raw) == expected
    assert validated_phone(raw) == expected


@pytest.mark.parametrize("raw", ["12345", "0812345678", "+25471234567", "not a phone"])
def test_phone_invalid(raw) -> None:
    with pytest.raises(ValueError):
        validated_phone(raw)


# ---- bookings (plan test 4) ----
def test_create_booking_201(client, staff_headers) -> None:
    r = client.post("/bookings", json=_booking(), headers=staff_headers)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "requested"
    assert body["phone"] == "+254712345678"
    assert body["patient_id"] is None


def test_create_booking_links_patient_by_hospital_id(client, staff_headers) -> None:
    r = client.post("/bookings", json=_booking(hospital_id="GURA-SYN-0001"), headers=staff_headers)
    assert r.status_code == 201, r.text
    assert r.json()["patient_id"] is not None and r.json()["hospital_id"] == "GURA-SYN-0001"


def test_booking_idempotent_repeat(client, staff_headers) -> None:
    key = f"test-{uuid4()}"
    first = client.post("/bookings", json=_booking(idempotency_key=key), headers=staff_headers)
    assert first.status_code == 201, first.text
    again = client.post("/bookings", json=_booking(idempotency_key=key, department="Dental"), headers=staff_headers)
    assert again.status_code == 200, again.text
    assert again.json()["id"] == first.json()["id"]
    assert again.json()["department"] == "Ophthalmology"


@pytest.mark.parametrize(
    "overrides",
    [
        {"preferred_date": (nairobi_today() - timedelta(days=1)).isoformat()},
        {"phone": "12345"},
        {"department": "   "},
        {"preferred_time_window": "midnight"},
    ],
)
def test_booking_validation_422(client, staff_headers, overrides) -> None:
    r = client.post("/bookings", json=_booking(**overrides), headers=staff_headers)
    assert r.status_code == 422, r.text
    assert "detail" in r.json()


def test_booking_today_is_allowed(client, staff_headers) -> None:
    r = client.post("/bookings", json=_booking(preferred_date=nairobi_today().isoformat()), headers=staff_headers)
    assert r.status_code == 201, r.text


def test_patient_booking_forced_to_own_record(client, patient_headers) -> None:
    r = client.post(
        "/bookings",
        json=_booking(hospital_id="GURA-SYN-0001", patient_name="SYN Achieng Otieno"),
        headers=patient_headers,
    )
    assert r.status_code == 201, r.text
    assert r.json()["hospital_id"] == "GURA-SYN-0003"  # body hospital_id ignored


def test_patient_cannot_replay_someone_elses_key(client, staff_headers, patient_headers) -> None:
    key = f"test-{uuid4()}"
    assert client.post("/bookings", json=_booking(idempotency_key=key), headers=staff_headers).status_code == 201
    r = client.post("/bookings", json=_booking(idempotency_key=key), headers=patient_headers)
    assert r.status_code == 409


def test_list_bookings_staff_with_filter(client, staff_headers) -> None:
    r = client.get("/bookings", params={"status": "slipped"}, headers=staff_headers)
    assert r.status_code == 200, r.text
    rows = r.json()["bookings"]
    assert rows and all(b["status"] == "slipped" for b in rows)
    assert any(b["department"] == "Diabetes clinic" for b in rows)
    assert len(client.get("/bookings", headers=staff_headers).json()["bookings"]) > len(rows)


def test_list_bookings_bad_status_422(client, staff_headers) -> None:
    assert client.get("/bookings", params={"status": "nope"}, headers=staff_headers).status_code == 422


def test_bookings_auth(client, patient_headers) -> None:
    assert client.post("/bookings", json=_booking()).status_code == 401
    assert client.get("/bookings").status_code == 401
    assert client.get("/bookings", headers=patient_headers).status_code == 403


# ---- referrals (plan test 5) ----
def _referral(**overrides) -> dict:
    body = {
        "patient_name": "SYN Referral Patient",
        "phone": "+254700000299",
        "camp_name": "SYN Test Camp",
        "camp_date": (nairobi_today() - timedelta(days=10)).isoformat(),
        "referred_to_department": "Ophthalmology",
        "reason": "SYN cataract screening follow-up",
    }
    body.update(overrides)
    return body


def test_create_referral_appears_in_pending(client, staff_headers) -> None:
    r = client.post("/referrals", json=_referral(), headers=staff_headers)
    assert r.status_code == 201, r.text
    created = r.json()
    assert created["status"] == "pending" and created["contacted"] is False
    assert created["days_since_camp"] == 10

    r = client.get("/referrals/pending", headers=staff_headers)
    assert r.status_code == 200, r.text
    rows = r.json()["referrals"]
    ids = [x["id"] for x in rows]
    assert created["id"] in ids
    assert all(x["status"] in ("pending", "contacted") for x in rows)
    camp_dates = [x["camp_date"] for x in rows]
    assert camp_dates == sorted(camp_dates)  # oldest camp first
    seeded = {x["patient_name"]: x for x in rows if x["camp_name"] == "SYN Kibera Community Camp"}
    assert seeded["SYN Peter Mwangi"]["contacted"] is True
    assert seeded["SYN Grace Wambui"]["contacted"] is False
    assert seeded["SYN Grace Wambui"]["days_since_camp"] >= 4


def test_referral_links_patient(client, staff_headers) -> None:
    r = client.post("/referrals", json=_referral(hospital_id="GURA-SYN-0002"), headers=staff_headers)
    assert r.status_code == 201 and r.json()["patient_id"] is not None


@pytest.mark.parametrize(
    "overrides",
    [{"phone": "abc"}, {"camp_name": ""}, {"camp_date": (nairobi_today() + timedelta(days=1)).isoformat()}],
)
def test_referral_validation_422(client, staff_headers, overrides) -> None:
    assert client.post("/referrals", json=_referral(**overrides), headers=staff_headers).status_code == 422


def test_referrals_patient_forbidden(client, patient_headers) -> None:
    assert client.post("/referrals", json=_referral(), headers=patient_headers).status_code == 403
    assert client.get("/referrals/pending", headers=patient_headers).status_code == 403
    assert client.get("/referrals/pending").status_code == 401
