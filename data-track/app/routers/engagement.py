from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit, followup_service
from ..deps import Actor, get_actor, get_db
from ..models import AuditLog, EngagementLog, FollowupTask, ReferralEvent, Visit, utcnow
from ..schemas import (
    DischargeIn,
    EngagementCreate,
    EngagementOut,
    FeedbackIn,
    FollowupComplete,
    FollowupCreate,
    FollowupOut,
)

router = APIRouter(tags=["engagement & follow-up"])


@router.post("/engagement", response_model=EngagementOut, status_code=201)
def log_engagement(body: EngagementCreate, db: Session = Depends(get_db), actor: Actor = Depends(get_actor)):
    """Record any message/call in either direction. The sender worker and the AI both use this."""
    row = EngagementLog(**body.model_dump())
    db.add(row)
    db.flush()
    audit.record(db, actor=actor.name, actor_role=actor.role, action="engagement.log", entity_type="engagement",
                 entity_id=row.id, detail={"kind": row.kind, "channel": row.channel, "dir": row.direction})
    db.commit()
    return row


@router.get("/engagement", response_model=list[EngagementOut])
def list_engagement(patient_id: str | None = None, kind: str | None = None, status: str | None = None,
                    limit: int = 100, db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    stmt = select(EngagementLog).order_by(EngagementLog.created_at.desc()).limit(limit)
    if patient_id:
        stmt = stmt.where(EngagementLog.patient_id == patient_id)
    if kind:
        stmt = stmt.where(EngagementLog.kind == kind)
    if status:  # e.g. status=queued lets the sender worker pick up outbound messages
        stmt = stmt.where(EngagementLog.status == status)
    return db.scalars(stmt).all()


@router.get("/followups/due", response_model=list[FollowupOut])
def due_followups(include_future_hours: int = 0, task_type: str | None = None, limit: int = 100,
                  db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    """Work queue for the sender / call team: pending tasks whose due time has passed."""
    from datetime import timedelta
    cutoff = utcnow() + timedelta(hours=include_future_hours)
    stmt = select(FollowupTask).where(FollowupTask.status == "pending", FollowupTask.due_at <= cutoff) \
        .order_by(FollowupTask.due_at).limit(limit)
    if task_type:
        stmt = stmt.where(FollowupTask.task_type == task_type)
    return db.scalars(stmt).all()


@router.post("/followups", response_model=FollowupOut, status_code=201)
def create_followup(body: FollowupCreate, db: Session = Depends(get_db), actor: Actor = Depends(get_actor)):
    """Raise a task for staff (used by the AI to flag emergencies / request a callback)."""
    from datetime import timedelta
    t = FollowupTask(task_type=body.task_type, patient_id=body.patient_id, channel=body.channel,
                     due_at=utcnow() + timedelta(minutes=body.due_in_minutes), message_template=body.task_type)
    db.add(t)
    db.flush()
    audit.record(db, actor=actor.name, actor_role=actor.role, action="followup.create", entity_type="followup",
                 entity_id=t.id, detail={"type": body.task_type, "note": body.note})
    db.commit()
    return t


@router.post("/followups/{task_id}/complete", response_model=FollowupOut)
def complete_followup(task_id: str, body: FollowupComplete, db: Session = Depends(get_db),
                      actor: Actor = Depends(get_actor)):
    t = db.get(FollowupTask, task_id)
    if not t:
        raise HTTPException(404, "Task not found")
    if t.status != "pending":
        raise HTTPException(409, f"Task already {t.status}")
    now = utcnow()
    t.status, t.completed_at = ("failed" if body.outcome in ("wrong_number",) else "done"), now
    if t.referral_id:
        r = db.get(ReferralEvent, t.referral_id)
        if r:
            r.attempts += 1
            r.last_updated_at = now
            if body.outcome in ("reached", "booked") and r.status == "referred":
                r.status, r.contacted_at = "contacted", now
            if body.outcome == "booked" and r.status in ("referred", "contacted"):
                r.status, r.booked_at = "booked", now
                followup_service.cancel_pending_for_referral(db, r.id, "booked")
            if body.outcome == "declined":
                r.status = "declined"
                followup_service.cancel_pending_for_referral(db, r.id, "declined")
    audit.record(db, actor=actor.name, actor_role=actor.role, action="followup.complete", entity_type="followup",
                 entity_id=t.id, detail={"outcome": body.outcome, "note": body.note})
    db.commit()
    return t


@router.post("/visits/{visit_id}/discharge", response_model=list[FollowupOut])
def discharge(visit_id: str, body: DischargeIn, db: Session = Depends(get_db), actor: Actor = Depends(get_actor)):
    """Mark a visit discharged and auto-create the post-visit retention loop."""
    v = db.get(Visit, visit_id)
    if not v:
        raise HTTPException(404, "Visit not found")
    v.discharged_at = body.discharged_at or utcnow()
    v.next_appointment_at = body.next_appointment_at or v.next_appointment_at
    tasks = followup_service.plan_post_visit(db, v, actor=actor.name)
    audit.record(db, actor=actor.name, actor_role=actor.role, action="visit.discharge", entity_type="visit", entity_id=v.id)
    db.commit()
    return tasks


@router.post("/feedback", response_model=EngagementOut, status_code=201)
def post_visit_feedback(body: FeedbackIn, db: Session = Depends(get_db), actor: Actor = Depends(get_actor)):
    """Patient's reply to 'how are you feeling?' / service rating. 'worse' raises a staff task."""
    row = EngagementLog(
        patient_id=body.patient_id, channel=body.channel, direction="inbound", kind="feedback", status="replied",
        message=body.comment, related_type="visit" if body.visit_id else None, related_id=body.visit_id,
        payload=body.model_dump(mode="json", exclude={"comment"}),
    )
    db.add(row)
    if body.feeling == "worse" or body.returned_to_hospital:
        db.add(FollowupTask(task_type="clinical_callback", patient_id=body.patient_id, visit_id=body.visit_id,
                            channel="call", due_at=utcnow(), message_template="clinical_callback"))
    db.flush()
    audit.record(db, actor=actor.name, actor_role=actor.role, action="feedback.record", entity_type="engagement",
                 entity_id=row.id, detail={"feeling": body.feeling, "rating": body.rating})
    db.commit()
    return row


@router.get("/audit")
def audit_trail(entity_id: str | None = None, entity_type: str | None = None, actor: str | None = None,
                limit: int = 100, db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    stmt = select(AuditLog).order_by(AuditLog.id.desc()).limit(limit)
    if entity_id:
        stmt = stmt.where(AuditLog.entity_id == entity_id)
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    if actor:
        stmt = stmt.where(AuditLog.actor == actor)
    return [
        {"id": a.id, "at": a.at, "actor": a.actor, "role": a.actor_role, "action": a.action,
         "entity_type": a.entity_type, "entity_id": a.entity_id, "detail": a.detail}
        for a in db.scalars(stmt)
    ]
