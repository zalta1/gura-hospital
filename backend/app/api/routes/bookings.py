from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.agents.context import SessionContext
from app.api.deps import get_current_context, require_roles
from app.api.schemas_p1 import BookingCreate
from app.core.errors import AppError
from app.db.models import BookingRequest, BookingStatus, Patient, Role
from app.db.session import get_db
from app.services.actor import STAFF_ROLES
from app.services.lab_status import as_utc

router = APIRouter(prefix="/bookings", tags=["bookings"])


def booking_out(b: BookingRequest) -> dict:
    return {
        "id": str(b.id),
        "patient_id": str(b.patient_id) if b.patient_id else None,
        "patient_name": b.patient_name,
        "phone": b.phone,
        "hospital_id": b.hospital_id,
        "department": b.department,
        "preferred_date": b.preferred_date.isoformat() if b.preferred_date else None,
        "preferred_time_window": b.preferred_time_window,
        "reason": b.reason,
        "source": b.source.value,
        "status": b.status.value,
        "scheduled_for": as_utc(b.scheduled_for).isoformat() if b.scheduled_for else None,
        "idempotency_key": b.idempotency_key,
        "is_synthetic": b.is_synthetic,
        "created_at": as_utc(b.created_at).isoformat(),
    }


def _existing(db: Session, ctx: SessionContext, key: str) -> BookingRequest | None:
    return db.scalar(
        select(BookingRequest).where(
            BookingRequest.organization_id == ctx.organization_id,
            BookingRequest.idempotency_key == key,
        )
    )


def _replay(ctx: SessionContext, existing: BookingRequest, response: Response) -> dict:
    # A patient must not be able to read someone else's booking by guessing a key.
    if ctx.role == Role.patient and existing.patient_id != ctx.patient_id:
        raise AppError("Idempotency key already used.", 409)
    response.status_code = status.HTTP_200_OK
    return booking_out(existing)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_booking(
    body: BookingCreate,
    response: Response,
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(get_current_context),
) -> dict:
    if ctx.role != Role.patient and ctx.role not in STAFF_ROLES:
        raise AppError("Insufficient role.", 403)

    if body.idempotency_key and (existing := _existing(db, ctx, body.idempotency_key)):
        return _replay(ctx, existing, response)

    patient: Patient | None = None
    if ctx.role == Role.patient:
        # Patients can only book for themselves, whatever the body says.
        patient = db.get(Patient, ctx.patient_id) if ctx.patient_id else None
        if not patient or patient.organization_id != ctx.organization_id:
            raise AppError("Patient not found.", 404)
    elif body.hospital_id:
        patient = db.scalar(
            select(Patient).where(
                Patient.organization_id == ctx.organization_id, Patient.mrn == body.hospital_id.strip()
            )
        )

    booking = BookingRequest(
        organization_id=ctx.organization_id,
        patient_id=patient.id if patient else None,
        patient_name=body.patient_name,
        phone=body.phone,
        hospital_id=patient.mrn if patient else (body.hospital_id.strip() if body.hospital_id else None),
        department=body.department,
        preferred_date=body.preferred_date,
        preferred_time_window=body.preferred_time_window,
        reason=body.reason,
        source=body.source,
        status=BookingStatus.requested,
        idempotency_key=body.idempotency_key,
    )
    db.add(booking)
    try:
        db.flush()
    except IntegrityError:
        # Lost a race on the same idempotency key: return the winner.
        db.rollback()
        existing = _existing(db, ctx, body.idempotency_key) if body.idempotency_key else None
        if not existing:
            raise
        return _replay(ctx, existing, response)
    return booking_out(booking)


@router.get("")
def list_bookings(
    status_filter: BookingStatus | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES)),
) -> dict:
    q = select(BookingRequest).where(BookingRequest.organization_id == ctx.organization_id)
    if status_filter is not None:
        q = q.where(BookingRequest.status == status_filter)
    rows = db.scalars(q.order_by(BookingRequest.created_at.desc()).limit(200)).all()
    return {"bookings": [booking_out(b) for b in rows]}
