from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.errors import AppError
from app.db.base import Base
from app.db.models import LabOrder, LabPriority, LabStatus, LabStatusHistory, Organization, Patient
from app.db.session import SessionLocal, engine
from app.main import create_app
from app.seed_p1 import seed_p1
from app.services import lab_status


@pytest.fixture(scope="module")
def client() -> TestClient:
    Base.metadata.create_all(bind=engine)
    seed_p1()
    seed_p1()  # idempotent
    return TestClient(create_app())


@pytest.fixture
def db(client):
    s = SessionLocal()
    yield s
    s.rollback()
    s.close()


@pytest.fixture(scope="module")
def staff_headers(client) -> dict:
    r = client.post("/auth/demo-login", json={"persona": "staff"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _new_lab(db, priority=LabPriority.routine) -> LabOrder:
    org = db.scalar(select(Organization).where(Organization.slug == "gura-hospital"))
    patient = db.scalar(select(Patient).where(Patient.mrn == "GURA-SYN-0002"))
    lab = LabOrder(
        organization_id=org.id,
        patient_id=patient.id,
        test_code="TEST",
        test_name="SYN test",
        ordered_by="SYN tester",
        priority=priority,
        is_synthetic=True,
    )
    db.add(lab)
    db.flush()
    return lab


def test_legal_path_writes_history(db) -> None:
    lab = _new_lab(db)
    for target in (LabStatus.sample_collected, LabStatus.in_lab, LabStatus.resulted, LabStatus.released):
        lab_status.transition(db, lab, target, "SYN tester")
    rows = lab_status.history(db, lab)
    assert [r.to_status for r in rows] == [
        LabStatus.sample_collected, LabStatus.in_lab, LabStatus.resulted, LabStatus.released
    ]
    assert rows[0].from_status == LabStatus.ordered
    assert lab.status == LabStatus.released


@pytest.mark.parametrize(
    "path,target",
    [
        ([], LabStatus.in_lab),  # skip a step
        ([LabStatus.sample_collected], LabStatus.ordered),  # backwards
        ([LabStatus.cancelled], LabStatus.sample_collected),  # from final
    ],
)
def test_illegal_transitions_409(db, path, target) -> None:
    lab = _new_lab(db)
    for step in path:
        lab_status.transition(db, lab, step, "SYN tester")
    with pytest.raises(AppError) as exc:
        lab_status.transition(db, lab, target, "SYN tester")
    assert exc.value.status_code == 409
    assert db.scalar(
        select(LabStatusHistory).where(
            LabStatusHistory.lab_order_id == lab.id, LabStatusHistory.to_status == target
        )
    ) is None


def test_any_non_final_can_cancel(db) -> None:
    lab = _new_lab(db)
    lab_status.transition(db, lab, LabStatus.sample_collected, "SYN tester")
    lab_status.transition(db, lab, LabStatus.cancelled, "SYN tester", reason="SYN sample lost")
    assert lab.status == LabStatus.cancelled


def test_stuck_detection_urgent_halves(db) -> None:
    now = datetime.now(timezone.utc)
    routine = _new_lab(db)
    urgent = _new_lab(db, LabPriority.urgent)
    for lab in (routine, urgent):
        lab_status.transition(db, lab, LabStatus.sample_collected, "SYN", at=now - timedelta(hours=1.5))
    assert lab_status.is_stuck(routine, now) == {"stuck": False, "hours_in_status": 1.5, "threshold_hours": 2}
    assert lab_status.is_stuck(urgent, now) == {"stuck": True, "hours_in_status": 1.5, "threshold_hours": 1}
    lab_status.transition(db, routine, LabStatus.in_lab, "SYN", at=now)
    lab_status.transition(db, routine, LabStatus.resulted, "SYN", at=now)
    lab_status.transition(db, routine, LabStatus.released, "SYN", at=now - timedelta(days=10))
    assert lab_status.is_stuck(routine, now)["stuck"] is False  # final never stuck


def test_naive_datetime_treated_as_utc(db) -> None:
    lab = _new_lab(db)
    lab.status_changed_at = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=5)
    assert lab_status.is_stuck(lab)["stuck"] is True


def test_labs_status_staff_by_hospital_id(client, staff_headers) -> None:
    r = client.get("/labs/status", params={"hospital_id": "GURA-SYN-0001"}, headers=staff_headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["patient"]["hospital_id"] == "GURA-SYN-0001"
    labs = {lab["test_code"]: lab for lab in body["labs"]}
    assert set(labs) == {"CBC", "HBA1C"}
    cbc = labs["CBC"]
    assert cbc["status"] == "in_lab" and cbc["status_label"] == "Being processed"
    assert cbc["stuck"] is True and cbc["threshold_hours"] == 12
    assert labs["HBA1C"]["status"] == "released" and labs["HBA1C"]["stuck"] is False
    assert [h["to_status"] for h in labs["HBA1C"]["history"]] == [
        "ordered", "sample_collected", "in_lab", "resulted", "released"
    ]


def test_labs_status_staff_by_phone(client, staff_headers) -> None:
    r = client.get("/labs/status", params={"phone": "0700 000 103"}, headers=staff_headers)
    assert r.status_code == 200, r.text
    assert r.json()["patient"]["hospital_id"] == "GURA-SYN-0003"


def test_labs_status_requires_auth(client) -> None:
    assert client.get("/labs/status", params={"hospital_id": "GURA-SYN-0001"}).status_code == 401


def test_labs_status_unknown_patient_404(client, staff_headers) -> None:
    r = client.get("/labs/status", params={"hospital_id": "GURA-NOPE-9999"}, headers=staff_headers)
    assert r.status_code == 404
    assert "detail" in r.json()


def test_labs_stuck(client, staff_headers) -> None:
    r = client.get("/labs/stuck", headers=staff_headers)
    assert r.status_code == 200, r.text
    codes = [lab["test_code"] for lab in r.json()["labs"]]
    assert codes[:2] == ["CBC", "MRDT"]  # oldest first
    assert "LIPID" not in codes and "HBA1C" not in codes


def test_labs_stuck_forbidden_for_patient(client) -> None:
    r = client.post("/auth/demo-login", json={"persona": "patient"})
    headers = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert client.get("/labs/stuck", headers=headers).status_code == 403
    # Patient sees only own labs (demo patient has none) even when asking for someone else.
    r = client.get("/labs/status", params={"hospital_id": "GURA-SYN-0001"}, headers=headers)
    assert r.status_code == 200
    assert r.json()["patient"]["hospital_id"] == "GH-10001"
    assert r.json()["labs"] == []
