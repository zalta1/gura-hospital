from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import patient_search
from ..deps import Actor, get_actor, get_db
from ..lab_service import to_status
from ..models import BookingRequest, FollowupTask, LabOrder, Patient, ReferralEvent, Visit
from ..schemas import PatientMatch, PatientOut, PatientSearchOut, PatientSummary

router = APIRouter(prefix="/patients", tags=["patients"])


def build_search(db: Session, **kw) -> PatientSearchOut:
    hits = patient_search.search(db, **kw)
    band = patient_search.confidence_band(hits)
    hint = None
    if band == "ambiguous":
        hint = "Several people could match. Ask for date of birth or phone number to confirm."
    elif band == "none":
        hint = "No match. Check spelling, or search by hospital ID / phone."
    return PatientSearchOut(
        confidence=band,
        hint=hint,
        matches=[
            PatientMatch(
                patient=PatientOut.model_validate(h["patient"]),
                score=h["score"],
                matched_on=h["matched_on"],
                same_name_count=h["same_name_count"],
                disambiguators=patient_search.disambiguators(db, h["patient"]),
            )
            for h in hits
        ],
    )


@router.get("/search", response_model=PatientSearchOut)
def search_patients(
    mrn: str | None = Query(None, description="Hospital ID, e.g. GH-000123"),
    phone: str | None = None,
    name: str | None = None,
    dob: date | None = None,
    db: Session = Depends(get_db),
    _: Actor = Depends(get_actor),
):
    if not any([mrn, phone, name, dob]):
        raise HTTPException(422, "Provide at least one of mrn, phone, name, dob")
    return build_search(db, mrn=mrn, phone=phone, name=name, dob=dob)


@router.get("/{patient_id}", response_model=PatientOut)
def get_patient(patient_id: str, db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    p = db.get(Patient, patient_id)
    if not p:
        raise HTTPException(404, "Patient not found")
    return p


@router.get("/{patient_id}/summary", response_model=PatientSummary)
def patient_summary(patient_id: str, db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    """One consolidated record - the 'scattered records into one summary' view."""
    p = db.get(Patient, patient_id)
    if not p:
        raise HTTPException(404, "Patient not found")
    visits = db.scalars(
        select(Visit).where(Visit.patient_id == p.id).order_by(Visit.started_at.desc()).limit(5)
    ).all()
    labs = db.scalars(
        select(LabOrder).where(LabOrder.patient_id == p.id, LabOrder.status.notin_(["collected", "cancelled"]))
        .order_by(LabOrder.ordered_at.desc())
    ).all()
    refs = db.scalars(select(ReferralEvent).where(ReferralEvent.patient_id == p.id)).all()
    tasks = db.scalars(
        select(FollowupTask).where(FollowupTask.patient_id == p.id, FollowupTask.status == "pending")
        .order_by(FollowupTask.due_at)
    ).all()
    books = db.scalars(
        select(BookingRequest).where(
            BookingRequest.patient_id == p.id, BookingRequest.status.in_(["pending", "needs_info", "confirmed"])
        )
    ).all()
    return PatientSummary(
        patient=PatientOut.model_validate(p),
        conditions=p.conditions or [],
        medications=p.medications or [],
        allergies=p.allergies or [],
        recent_visits=[
            {"id": v.id, "type": v.visit_type, "reason": v.reason, "clinic": v.clinic,
             "doctor": v.doctor, "at": v.started_at, "next_appointment_at": v.next_appointment_at}
            for v in visits
        ],
        active_lab_orders=[to_status(o) for o in labs],
        referrals=[{"id": r.id, "reason": r.reason, "status": r.status, "camp_id": r.camp_id} for r in refs],
        pending_followups=[{"id": t.id, "type": t.task_type, "due_at": t.due_at} for t in tasks],
        upcoming_bookings=[
            {"id": b.id, "status": b.status, "clinic": b.clinic, "preferred_date": b.preferred_date} for b in books
        ],
    )
