import csv
import io
from datetime import date, datetime

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import audit, followup_service, patient_search
from ..deps import Actor, get_actor, get_db
from ..models import Camp, ReferralEvent, utcnow
from ..schemas import CampCreate, CampOut, CsvImportOut, ReferralCreate, ReferralOut, ReferralUpdate

router = APIRouter(tags=["camps & referrals"])

FUNNEL = ["referred", "contacted", "booked", "attended"]
# allowed status moves (no_show/declined/closed reachable from any open state)
_FORWARD = {
    "referred": {"contacted", "booked", "attended", "declined", "closed", "no_show"},
    "contacted": {"booked", "attended", "declined", "closed", "no_show"},
    "booked": {"attended", "no_show", "declined", "closed"},
    "no_show": {"contacted", "booked", "declined", "closed"},
    "attended": {"closed"},
    "declined": set(),
    "closed": set(),
}


def _link_patient(db: Session, name: str, phone: str | None, dob: date | None) -> str | None:
    """Try to attach a camp attendee to an existing patient (needs phone or DOB to agree)."""
    if not (phone or dob):
        return None
    hits = patient_search.search(db, name=name, phone=phone, dob=dob, limit=2)
    if hits and hits[0]["score"] >= 90 and len(hits[0]["matched_on"]) >= 2:
        return hits[0]["patient"].id
    return None


def _create_referral(db: Session, camp: Camp, body: ReferralCreate, actor: Actor) -> ReferralEvent:
    pid = body.patient_id or _link_patient(db, body.name, body.phone, body.dob)
    r = ReferralEvent(
        camp_id=camp.id, patient_id=pid, name=body.name.strip(),
        phone=patient_search.normalize_phone(body.phone), dob=body.dob, language=body.language,
        reason=body.reason, risk=body.risk,
    )
    db.add(r)
    db.flush()
    followup_service.plan_camp_followups(db, r, actor=actor.name)
    audit.record(db, actor=actor.name, actor_role=actor.role, action="referral.create",
                 entity_type="referral", entity_id=r.id, detail={"camp": camp.id, "reason": r.reason})
    return r


@router.post("/camps", response_model=CampOut, status_code=201)
def create_camp(body: CampCreate, db: Session = Depends(get_db), actor: Actor = Depends(get_actor)):
    c = Camp(**body.model_dump())
    db.add(c)
    db.flush()
    audit.record(db, actor=actor.name, actor_role=actor.role, action="camp.create", entity_type="camp", entity_id=c.id)
    db.commit()
    return c


@router.get("/camps", response_model=list[CampOut])
def list_camps(db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    return db.scalars(select(Camp).order_by(Camp.held_on.desc())).all()


@router.post("/camps/{camp_id}/referrals", response_model=ReferralOut, status_code=201)
def add_referral(camp_id: str, body: ReferralCreate, db: Session = Depends(get_db),
                 actor: Actor = Depends(get_actor)):
    camp = db.get(Camp, camp_id)
    if not camp:
        raise HTTPException(404, "Camp not found")
    r = _create_referral(db, camp, body, actor)
    db.commit()
    return r


@router.post("/camps/{camp_id}/referrals/csv", response_model=CsvImportOut)
async def import_csv(camp_id: str, file: UploadFile = File(...), db: Session = Depends(get_db),
                     actor: Actor = Depends(get_actor)):
    """CSV columns: name, phone, dob (YYYY-MM-DD), reason, risk(low|medium|high), language(en|sw).
    Only `name` and `reason` are required. Bad rows are reported, good rows still import."""
    camp = db.get(Camp, camp_id)
    if not camp:
        raise HTTPException(404, "Camp not found")
    text = (await file.read()).decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    created, skipped, linked = 0, [], 0
    for i, row in enumerate(reader, start=2):
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        try:
            body = ReferralCreate(
                name=row["name"], phone=row.get("phone") or None,
                dob=date.fromisoformat(row["dob"]) if row.get("dob") else None,
                language=(row.get("language") or "en").lower(), reason=row["reason"],
                risk=(row.get("risk") or "medium").lower(),
            )
            if not body.name or not body.reason:
                raise ValueError("name and reason are required")
        except Exception as e:  # noqa: BLE001 - report any bad row, keep going
            skipped.append({"line": i, "error": str(e), "row": row})
            continue
        r = _create_referral(db, camp, body, actor)
        created += 1
        linked += 1 if r.patient_id else 0
    db.commit()
    return CsvImportOut(created=created, skipped=skipped, matched_existing_patients=linked)


@router.get("/referrals", response_model=list[ReferralOut])
def list_referrals(camp_id: str | None = None, status: str | None = None, limit: int = 200,
                   db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    stmt = select(ReferralEvent).order_by(ReferralEvent.referred_at.desc()).limit(limit)
    if camp_id:
        stmt = stmt.where(ReferralEvent.camp_id == camp_id)
    if status:
        stmt = stmt.where(ReferralEvent.status == status)
    return db.scalars(stmt).all()


@router.patch("/referrals/{referral_id}", response_model=ReferralOut)
def update_referral(referral_id: str, body: ReferralUpdate, db: Session = Depends(get_db),
                    actor: Actor = Depends(get_actor)):
    r = db.get(ReferralEvent, referral_id)
    if not r:
        raise HTTPException(404, "Referral not found")
    now = utcnow()
    before = r.status
    if body.status and body.status != r.status:
        if body.status not in _FORWARD.get(r.status, set()):
            raise HTTPException(409, f"Cannot move referral {r.status} -> {body.status}")
        r.status = body.status
        if body.status == "contacted":
            r.contacted_at = now
        elif body.status == "booked":
            r.contacted_at = r.contacted_at or now
            r.booked_at = now
        elif body.status == "attended":
            r.contacted_at = r.contacted_at or now
            r.booked_at = r.booked_at or now
            r.attended_at = now
        if body.status in ("booked", "attended", "declined", "closed"):
            followup_service.cancel_pending_for_referral(db, r.id, body.status)
        if body.status == "no_show":  # one re-engagement attempt
            followup_service.plan_camp_followups(db, r, base=now)
    if body.appointment_at:
        r.appointment_at = body.appointment_at
    if body.outcome:
        r.outcome = body.outcome
    r.last_updated_at = now
    audit.record(db, actor=actor.name, actor_role=actor.role, action="referral.update",
                 entity_type="referral", entity_id=r.id,
                 detail={"from": before, "to": r.status, "outcome": r.outcome, "note": body.note})
    db.commit()
    return r


@router.get("/camps/{camp_id}/funnel")
def camp_funnel(camp_id: str, db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    """Who has booked, who is still waiting, who showed up - for one camp."""
    camp = db.get(Camp, camp_id)
    if not camp:
        raise HTTPException(404, "Camp not found")
    return funnel_for(db, camp_id)


def funnel_for(db: Session, camp_id: str | None = None) -> dict:
    stmt = select(ReferralEvent.status, func.count()).group_by(ReferralEvent.status)
    if camp_id:
        stmt = stmt.where(ReferralEvent.camp_id == camp_id)
    counts = {s: n for s, n in db.execute(stmt).all()}
    total = sum(counts.values())
    reached_contact = sum(counts.get(s, 0) for s in ("contacted", "booked", "attended", "no_show", "closed"))
    booked = sum(counts.get(s, 0) for s in ("booked", "attended", "no_show"))
    attended = counts.get("attended", 0)
    return {
        "total_referred": total,
        "by_status": counts,
        "contacted_or_beyond": reached_contact,
        "booked_or_beyond": booked,
        "attended": attended,
        "still_waiting": counts.get("referred", 0),
        "contact_rate": round(reached_contact / total, 3) if total else 0,
        "show_rate": round(attended / total, 3) if total else 0,
    }
