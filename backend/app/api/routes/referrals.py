from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents.context import SessionContext
from app.api.deps import require_roles
from app.api.schemas_p1 import ReferralCreate
from app.db.models import Patient, ReferralEvent, ReferralStatus
from app.db.session import get_db
from app.services.actor import STAFF_ROLES, nairobi_today
from app.services.lab_status import as_utc

router = APIRouter(prefix="/referrals", tags=["referrals"])


def referral_out(r: ReferralEvent) -> dict:
    return {
        "id": str(r.id),
        "patient_id": str(r.patient_id) if r.patient_id else None,
        "patient_name": r.patient_name,
        "phone": r.phone,
        "camp_name": r.camp_name,
        "camp_date": r.camp_date.isoformat(),
        "referred_to_department": r.referred_to_department,
        "reason": r.reason,
        "status": r.status.value,
        "booking_request_id": str(r.booking_request_id) if r.booking_request_id else None,
        "last_contacted_at": as_utc(r.last_contacted_at).isoformat() if r.last_contacted_at else None,
        "days_since_camp": (nairobi_today() - r.camp_date).days,
        "contacted": r.status == ReferralStatus.contacted or r.last_contacted_at is not None,
        "is_synthetic": r.is_synthetic,
        "created_at": as_utc(r.created_at).isoformat(),
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def create_referral(
    body: ReferralCreate,
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES)),
) -> dict:
    patient = None
    if body.hospital_id:
        patient = db.scalar(
            select(Patient).where(
                Patient.organization_id == ctx.organization_id, Patient.mrn == body.hospital_id.strip()
            )
        )
    referral = ReferralEvent(
        organization_id=ctx.organization_id,
        patient_id=patient.id if patient else None,
        patient_name=body.patient_name,
        phone=body.phone,
        camp_name=body.camp_name,
        camp_date=body.camp_date,
        referred_to_department=body.referred_to_department,
        reason=body.reason,
        status=ReferralStatus.pending,
    )
    db.add(referral)
    db.flush()
    return referral_out(referral)


@router.get("/pending")
def pending_referrals(
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES)),
) -> dict:
    rows = db.scalars(
        select(ReferralEvent)
        .where(
            ReferralEvent.organization_id == ctx.organization_id,
            ReferralEvent.status.in_((ReferralStatus.pending, ReferralStatus.contacted)),
        )
        .order_by(ReferralEvent.camp_date.asc(), ReferralEvent.created_at.asc())
        .limit(200)
    ).all()
    return {"referrals": [referral_out(r) for r in rows]}
