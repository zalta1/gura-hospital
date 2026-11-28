from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from .. import lab_state
from ..deps import Actor, get_actor, get_db
from ..models import BookingRequest, EngagementLog, FollowupTask, LabOrder, utcnow
from .referrals import funnel_for

router = APIRouter(prefix="/dashboard", tags=["dashboard"])

ACTIVE = ["ordered", "sample_taken", "in_lab", "processing", "ready"]


def _active_orders(db: Session) -> list[LabOrder]:
    return db.scalars(
        select(LabOrder).options(joinedload(LabOrder.patient), joinedload(LabOrder.test))
        .where(LabOrder.status.in_(ACTIVE))
    ).unique().all()


def stuck_labs(db: Session) -> list[dict]:
    now = utcnow()
    rows = []
    for o in _active_orders(db):
        h = lab_state.health(o, now)
        if h.stuck:
            rows.append({
                "order_no": o.order_no, "order_id": o.id, "patient": f"{o.patient.first_name} {o.patient.last_name}",
                "mrn": o.patient.mrn, "phone": o.patient.phone, "test": o.test.name, "priority": o.priority,
                "status": o.status, "minutes_in_stage": h.minutes_in_stage, "limit_minutes": h.limit_minutes,
                "overdue_minutes": h.minutes_in_stage - (h.limit_minutes or 0), "reason": h.reason,
                "desk": o.current_desk, "last_updated": o.status_updated_at,
            })
    rows.sort(key=lambda r: (r["priority"] != "urgent", -r["overdue_minutes"]))
    return rows


def pending_followups(db: Session, limit: int = 100) -> list[dict]:
    now = utcnow()
    tasks = db.scalars(
        select(FollowupTask).where(FollowupTask.status == "pending", FollowupTask.due_at <= now + timedelta(hours=24))
        .order_by(FollowupTask.due_at).limit(limit)
    ).all()
    out = []
    for t in tasks:
        p = t.patient
        out.append({
            "id": t.id, "type": t.task_type, "channel": t.channel, "due_at": t.due_at,
            "overdue": t.due_at < now, "attempt_no": t.attempt_no,
            "patient": f"{p.first_name} {p.last_name}" if p else None, "phone": p.phone if p else None,
            "referral_id": t.referral_id, "visit_id": t.visit_id,
        })
    return out


@router.get("/stuck-labs")
def get_stuck_labs(db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    return stuck_labs(db)


@router.get("/pending-followups")
def get_pending_followups(limit: int = 100, db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    return pending_followups(db, limit)


@router.get("/referral-funnel")
def referral_funnel(db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    return funnel_for(db)


@router.get("/summary")
def summary(db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    now = utcnow()
    active = _active_orders(db)
    by_status = {s: 0 for s in ACTIVE}
    stuck = 0
    for o in active:
        by_status[o.status] += 1
        stuck += lab_state.health(o, now).stuck
    pend = db.scalar(select(func.count()).select_from(BookingRequest).where(BookingRequest.status.in_(["pending", "needs_info"])))
    due = db.scalar(select(func.count()).select_from(FollowupTask).where(FollowupTask.status == "pending", FollowupTask.due_at <= now))
    ratings = [
        (e.payload or {}).get("rating") for e in db.scalars(
            select(EngagementLog).where(EngagementLog.kind == "feedback").order_by(EngagementLog.created_at.desc()).limit(500)
        ) if (e.payload or {}).get("rating")
    ]
    feelings = {}
    for e in db.scalars(select(EngagementLog).where(EngagementLog.kind == "feedback").limit(500)):
        f = (e.payload or {}).get("feeling")
        if f:
            feelings[f] = feelings.get(f, 0) + 1
    return {
        "generated_at": now,
        "labs": {"active": len(active), "stuck": stuck, "by_status": by_status},
        "bookings": {"awaiting_staff": pend},
        "followups": {"due_now": due},
        "referrals": funnel_for(db),
        "feedback": {"avg_rating": round(sum(ratings) / len(ratings), 2) if ratings else None,
                     "responses": len(ratings), "feelings": feelings},
    }
