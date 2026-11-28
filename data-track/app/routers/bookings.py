from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .. import audit, patient_search
from ..deps import Actor, get_actor, get_db
from ..models import BookingRequest, ClinicSlot, EngagementLog, FollowupTask, Patient, utcnow
from ..schemas import BookingConfirm, BookingCreate, BookingCreated, BookingOut, SlotOut
from .patients import build_search

router = APIRouter(prefix="/bookings", tags=["bookings"])

ASK = {
    "en": {
        "patient_name": "your full name",
        "dob": "your date of birth",
        "reason": "the reason for the visit",
        "preferred_date": "which day suits you",
        "clinic": "which clinic or doctor you need",
        "phone": "a phone number we can reach you on",
    },
    "sw": {
        "patient_name": "jina lako kamili",
        "dob": "tarehe yako ya kuzaliwa",
        "reason": "sababu ya kuja hospitalini",
        "preferred_date": "siku inayokufaa",
        "clinic": "kliniki au daktari unayehitaji",
        "phone": "nambari ya simu tunayoweza kukupigia",
    },
}


def _slot_window(pref: date | None, pref_time: str | None) -> tuple[datetime, datetime]:
    start_d = pref or (utcnow().date() + timedelta(days=1))
    lo = datetime.combine(start_d, time(0, 0), tzinfo=timezone.utc)
    return lo, lo + timedelta(days=4)


def suggest_slots(db: Session, clinic: str | None, pref: date | None, pref_time: str | None, n: int = 4):
    lo, hi = _slot_window(pref, pref_time)
    stmt = select(ClinicSlot).where(
        ClinicSlot.booked_by_request_id.is_(None), ClinicSlot.starts_at >= max(lo, utcnow()), ClinicSlot.starts_at < hi
    ).order_by(ClinicSlot.starts_at)
    if clinic:
        stmt = stmt.where(ClinicSlot.clinic.ilike(f"%{clinic}%"))
    slots = db.scalars(stmt.limit(60)).all()
    # East Africa Time is UTC+3: morning < 12:00 EAT, afternoon 12-17, evening 17+
    def band(s: ClinicSlot) -> str:
        h = (s.starts_at.hour + 3) % 24
        return "morning" if h < 12 else "afternoon" if h < 17 else "evening"
    if pref_time in ("morning", "afternoon", "evening"):
        slots.sort(key=lambda s: (band(s) != pref_time, s.starts_at))
    elif pref_time and ":" in pref_time:
        hh = int(pref_time.split(":")[0])
        slots.sort(key=lambda s: (abs(((s.starts_at.hour + 3) % 24) - hh), s.starts_at))
    return slots[:n]


@router.post("", response_model=BookingCreated, status_code=201)
def create_booking(body: BookingCreate, db: Session = Depends(get_db), actor: Actor = Depends(get_actor)):
    """The AI posts the structured extraction here. We link the patient, work out what is
    still missing, find free slots and tell the AI what to ask next."""
    match = None
    patient: Patient | None = None
    if body.mrn or body.phone or body.patient_name:
        match = build_search(db, mrn=body.mrn, phone=body.phone, name=body.patient_name, dob=body.dob)
        if match.matches and match.confidence in ("exact", "probable"):
            patient = db.get(Patient, match.matches[0].patient.id)

    missing = []
    if not (patient or body.patient_name):
        missing.append("patient_name")
    if not (patient or body.dob):
        missing.append("dob")
    if not (body.phone or (patient and patient.phone)):
        missing.append("phone")
    if not body.reason:
        missing.append("reason")
    if not body.preferred_date:
        missing.append("preferred_date")
    if not body.clinic:
        missing.append("clinic")

    lang = body.language
    blocking = {"patient_name", "reason", "phone"} & set(missing)
    status = "needs_info" if blocking else "pending"
    b = BookingRequest(
        channel=body.channel, raw_text=body.raw_text, language=lang,
        patient_id=patient.id if patient else None,
        patient_name=body.patient_name or (f"{patient.first_name} {patient.last_name}" if patient else None),
        phone=patient_search.normalize_phone(body.phone) or (patient.phone if patient else None),
        dob=body.dob or (patient.dob if patient else None), reason=body.reason, clinic=body.clinic,
        preferred_date=body.preferred_date, preferred_time=body.preferred_time, urgency=body.urgency,
        status=status, extraction=body.extraction, confidence=body.confidence, missing_fields=missing,
    )
    db.add(b)
    db.flush()
    slots = suggest_slots(db, body.clinic, body.preferred_date, body.preferred_time) if not blocking else []
    audit.record(db, actor=actor.name, actor_role=actor.role, action="booking.create", entity_type="booking",
                 entity_id=b.id, detail={"channel": body.channel, "missing": missing, "linked_patient": bool(patient)})
    db.commit()

    asks = [ASK[lang][m] for m in missing if m in ASK[lang]]
    if missing:
        joiner = " and " if lang == "en" else " na "
        listed = ", ".join(asks[:-1]) + (joiner + asks[-1] if len(asks) > 1 else asks[0])
        hint = (f"To book you in, please send {listed}." if lang == "en"
                else f"Ili kukuwekea miadi, tafadhali tuma {listed}.")
    else:
        hint = ("Thank you - we have your request and will confirm a time shortly." if lang == "en"
                else "Asante - tumepokea ombi lako na tutakuthibitishia muda hivi karibuni.")
    return BookingCreated(
        booking=BookingOut.model_validate(b), patient_match=match, missing_fields=missing,
        suggested_slots=[SlotOut.model_validate(s) for s in slots], reply_hint=hint,
    )


@router.get("", response_model=list[BookingOut])
def list_bookings(status: str | None = None, limit: int = 100, db: Session = Depends(get_db),
                  _: Actor = Depends(get_actor)):
    stmt = select(BookingRequest).order_by(BookingRequest.created_at.desc()).limit(limit)
    if status:
        stmt = stmt.where(BookingRequest.status == status)
    return db.scalars(stmt).all()


@router.get("/slots", response_model=list[SlotOut])
def free_slots(clinic: str | None = None, on: date | None = None, days: int = 4,
               db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    """Free clinic slots for staff to confirm against."""
    lo = datetime.combine(on or utcnow().date(), time(0, 0), tzinfo=timezone.utc)
    stmt = select(ClinicSlot).where(
        ClinicSlot.booked_by_request_id.is_(None), ClinicSlot.starts_at >= max(lo, utcnow()),
        ClinicSlot.starts_at < lo + timedelta(days=days),
    ).order_by(ClinicSlot.starts_at)
    if clinic:
        stmt = stmt.where(ClinicSlot.clinic.ilike(f"%{clinic}%"))
    return db.scalars(stmt.limit(200)).all()


@router.post("/{booking_id}/confirm", response_model=BookingOut)
def confirm(booking_id: str, body: BookingConfirm, db: Session = Depends(get_db), actor: Actor = Depends(get_actor)):
    b = db.get(BookingRequest, booking_id)
    if not b:
        raise HTTPException(404, "Booking not found")
    if b.status == "confirmed":
        raise HTTPException(409, "Already confirmed")
    slot = db.get(ClinicSlot, body.slot_id)
    if not slot:
        raise HTTPException(404, "Slot not found")
    # Atomic claim: only succeeds if nobody else took the slot first.
    claimed = db.execute(
        update(ClinicSlot).where(ClinicSlot.id == slot.id, ClinicSlot.booked_by_request_id.is_(None))
        .values(booked_by_request_id=b.id)
    ).rowcount
    if not claimed:
        raise HTTPException(409, "That slot was just taken - pick another")
    b.slot_id, b.status, b.confirmed_at, b.clinic = slot.id, "confirmed", utcnow(), slot.clinic
    when = slot.starts_at.astimezone(timezone(timedelta(hours=3))).strftime("%a %d %b, %H:%M")
    en = f"Your appointment at {slot.clinic}" + (f" with {slot.doctor}" if slot.doctor else "") + f" is confirmed for {when}."
    sw = f"Miadi yako katika {slot.clinic}" + (f" na {slot.doctor}" if slot.doctor else "") + f" imethibitishwa: {when}."
    db.add(EngagementLog(patient_id=b.patient_id, channel="sms" if b.channel in ("sms", "phone", "voice") else b.channel,
                         direction="outbound", kind="booking_confirmation", status="queued",
                         message=sw if b.language == "sw" else en, related_type="booking", related_id=b.id,
                         payload={"slot_id": slot.id, "phone": b.phone}))
    db.add(FollowupTask(task_type="appointment_reminder", patient_id=b.patient_id, channel="sms",
                        due_at=slot.starts_at - timedelta(hours=24), message_template="appointment_reminder"))
    audit.record(db, actor=actor.name, actor_role=actor.role, action="booking.confirm", entity_type="booking",
                 entity_id=b.id, detail={"slot": slot.id})
    db.commit()
    return b


@router.post("/{booking_id}/cancel", response_model=BookingOut)
def cancel(booking_id: str, db: Session = Depends(get_db), actor: Actor = Depends(get_actor)):
    b = db.get(BookingRequest, booking_id)
    if not b:
        raise HTTPException(404, "Booking not found")
    if b.slot_id:
        db.execute(update(ClinicSlot).where(ClinicSlot.id == b.slot_id).values(booked_by_request_id=None))
    b.status = "cancelled"
    audit.record(db, actor=actor.name, actor_role=actor.role, action="booking.cancel", entity_type="booking", entity_id=b.id)
    db.commit()
    return b
