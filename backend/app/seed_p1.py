"""SYNTHETIC Person 1 seed: labs, bookings, referrals, engagement. Fictional people only.

Idempotent: run `python -m app.seed_p1` as often as you like.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.base import Base
from app.db.models import (
    BookingRequest,
    BookingSource,
    BookingStatus,
    EngagementChannel,
    EngagementDirection,
    EngagementLog,
    EngagementStatus,
    LabOrder,
    LabPriority,
    LabStatus,
    LabStatusHistory,
    Organization,
    Patient,
    ReferralEvent,
    ReferralStatus,
)
from app.db.session import SessionLocal, engine
from app.seed import seed as seed_base
from app.services.lab_status import transition

SEED_ACTOR = "SYN seed"
CAMP = "SYN Kibera Community Camp"
NAIROBI_TZ = "Africa/Nairobi"

PATIENTS = [
    ("GURA-SYN-0001", "SYN Mohammed", "Ahmed", "+254700000101"),
    ("GURA-SYN-0002", "SYN Mohamed", "Ahmed", "+254700000102"),
    ("GURA-SYN-0003", "SYN Achieng", "Otieno", "+254700000103"),
]


def _patient(db: Session, org: Organization, mrn: str, first: str, last: str, phone: str) -> Patient:
    p = db.scalar(select(Patient).where(Patient.organization_id == org.id, Patient.mrn == mrn))
    if p:
        return p
    p = Patient(
        organization_id=org.id,
        mrn=mrn,
        first_name=first,
        last_name=last,
        phone=phone,
        preferred_timezone=NAIROBI_TZ,
        ehr_external_id=f"SYN-{mrn}",
    )
    db.add(p)
    db.flush()
    return p


def _lab(
    db: Session,
    org: Organization,
    patient: Patient,
    code: str,
    name: str,
    path: list[tuple[LabStatus, datetime]],
    priority: LabPriority = LabPriority.routine,
) -> LabOrder:
    """Create a lab ordered at path[0] time, then walk it through the remaining statuses."""
    existing = db.scalar(
        select(LabOrder).where(LabOrder.patient_id == patient.id, LabOrder.test_code == code)
    )
    if existing:
        return existing
    ordered_at = path[0][1]
    lab = LabOrder(
        organization_id=org.id,
        patient_id=patient.id,
        test_code=code,
        test_name=name,
        status=LabStatus.ordered,
        ordered_by="SYN Dr. Wanjiru Kamau",
        priority=priority,
        status_changed_at=ordered_at,
        notes="SYNTHETIC lab order for demo.",
        is_synthetic=True,
        created_at=ordered_at,
    )
    db.add(lab)
    db.flush()
    db.add(
        LabStatusHistory(
            organization_id=org.id,
            lab_order_id=lab.id,
            from_status=None,
            to_status=LabStatus.ordered,
            changed_by=SEED_ACTOR,
            changed_at=ordered_at,
            is_synthetic=True,
        )
    )
    for status, at in path[1:]:
        transition(db, lab, status, SEED_ACTOR, at=at)
    return lab


def seed_p1(now: datetime | None = None) -> None:
    seed_base()  # org + staff accounts; returns early if already present
    Base.metadata.create_all(bind=engine)
    from app.services.engagements import ensure_delivery_columns

    ensure_delivery_columns(engine)  # older dev DBs: add engagement delivery columns
    now = now or datetime.now(timezone.utc)
    h = lambda hours: now - timedelta(hours=hours)  # noqa: E731
    db = SessionLocal()
    try:
        org = db.scalar(select(Organization).where(Organization.slug == "gura-hospital"))
        p1, p2, p3 = (_patient(db, org, *row) for row in PATIENTS)

        S = LabStatus
        stuck_cbc = _lab(
            db, org, p1, "CBC", "Complete Blood Count",
            [(S.ordered, h(34)), (S.sample_collected, h(32)), (S.in_lab, h(30))],
            priority=LabPriority.urgent,
        )
        _lab(
            db, org, p3, "MRDT", "Malaria RDT",
            [(S.ordered, h(9)), (S.sample_collected, h(8.5)), (S.in_lab, h(8)), (S.resulted, h(6))],
        )
        _lab(
            db, org, p2, "LIPID", "Lipid panel",
            [(S.ordered, h(1)), (S.sample_collected, h(0.5))],
        )
        _lab(
            db, org, p1, "HBA1C", "HbA1c",
            [
                (S.ordered, h(72)), (S.sample_collected, h(71)), (S.in_lab, h(70)),
                (S.resulted, h(50)), (S.released, h(48)),
            ],
        )

        bookings = [
            ("syn-booking-slipped-0003", p3, "Diabetes clinic", BookingStatus.slipped, now - timedelta(days=3)),
            ("syn-booking-requested-0002", p2, "General OPD", BookingStatus.requested, None),
        ]
        for key, patient, dept, status, scheduled in bookings:
            if db.scalar(select(BookingRequest.id).where(
                BookingRequest.organization_id == org.id, BookingRequest.idempotency_key == key
            )):
                continue
            db.add(BookingRequest(
                organization_id=org.id,
                patient_id=patient.id,
                patient_name=f"{patient.first_name} {patient.last_name}",
                phone=patient.phone,
                hospital_id=patient.mrn,
                department=dept,
                preferred_date=(now + timedelta(days=2)).date() if scheduled is None else None,
                preferred_time_window="morning",
                reason="SYNTHETIC follow-up visit (logistics only).",
                source=BookingSource.staff,
                status=status,
                scheduled_for=scheduled,
                idempotency_key=key,
                is_synthetic=True,
            ))

        camp_date = (now - timedelta(days=5)).date()
        referrals = [
            ("SYN Grace Wambui", "+254700000201", "Ophthalmology", ReferralStatus.pending, None),
            ("SYN Peter Mwangi", "+254700000202", "Diabetes clinic", ReferralStatus.contacted, h(24)),
        ]
        for name, phone, dept, status, contacted in referrals:
            if db.scalar(select(ReferralEvent.id).where(
                ReferralEvent.organization_id == org.id,
                ReferralEvent.camp_name == CAMP,
                ReferralEvent.patient_name == name,
            )):
                continue
            db.add(ReferralEvent(
                organization_id=org.id,
                patient_name=name,
                phone=phone,
                camp_name=CAMP,
                camp_date=camp_date,
                referred_to_department=dept,
                reason="SYNTHETIC camp referral for follow-up visit.",
                status=status,
                last_contacted_at=contacted,
                is_synthetic=True,
            ))

        if not db.scalar(select(EngagementLog.id).where(EngagementLog.related_id == stuck_cbc.id)):
            db.add(EngagementLog(
                organization_id=org.id,
                patient_id=p1.id,
                related_type="lab",
                related_id=stuck_cbc.id,
                channel=EngagementChannel.sms,
                direction=EngagementDirection.outbound,
                message=(
                    "SYNTHETIC: Hello from Gura Hospital. Your CBC test is still being processed. "
                    "We will update you soon."
                ),
                status=EngagementStatus.pending_approval,
                created_by=SEED_ACTOR,
                is_synthetic=True,
            ))

        db.commit()
        print("Seeded Person 1 synthetic labs/bookings/referrals/engagement.")
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    seed_p1()
