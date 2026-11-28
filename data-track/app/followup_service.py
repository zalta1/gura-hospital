"""Automatic follow-up sequences. This module only *plans* work (rows in followup_tasks);
a sender (SMS/WhatsApp/call worker owned by the backend team) polls GET /followups/due,
sends, then calls POST /followups/{id}/complete and logs to /engagement.

Camp sequence (stops the moment the person books or attends):
    high risk : call +4h  -> sms +1d -> call +3d -> call +7d
    others    : call +1d  -> sms +3d -> call +7d
Post-visit sequence: check-in +2d (how are you feeling?) -> appointment reminder 24h before.
"""
from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import audit
from .models import FollowupTask, ReferralEvent, Visit, utcnow

CAMP_SEQUENCE = {
    "high": [(4, "call", "camp_call"), (24, "sms", "camp_reminder"), (72, "call", "camp_call"), (168, "call", "camp_call")],
    "default": [(24, "call", "camp_call"), (72, "sms", "camp_reminder"), (168, "call", "camp_call")],
}

OPEN_STATES = {"referred", "contacted"}


def plan_camp_followups(db: Session, r: ReferralEvent, *, base: datetime | None = None, actor: str = "system") -> list[FollowupTask]:
    base = base or r.referred_at
    steps = CAMP_SEQUENCE["high" if r.risk == "high" else "default"]
    tasks = []
    for i, (hrs, channel, template) in enumerate(steps, start=1):
        if channel == "sms" and r.language == "sw":
            template = template + "_sw"
        t = FollowupTask(
            task_type=template.removesuffix("_sw"), patient_id=r.patient_id, referral_id=r.id,
            channel=channel if r.phone else "call", due_at=base + timedelta(hours=hrs),
            attempt_no=i, message_template=template,
        )
        db.add(t)
        tasks.append(t)
    audit.record(db, actor=actor, action="followup.plan", entity_type="referral", entity_id=r.id,
                 detail={"tasks": len(tasks)})
    return tasks


def cancel_pending_for_referral(db: Session, referral_id: str, reason: str) -> int:
    rows = db.scalars(
        select(FollowupTask).where(FollowupTask.referral_id == referral_id, FollowupTask.status == "pending")
    ).all()
    for t in rows:
        t.status = "skipped"
        t.completed_at = utcnow()
    return len(rows)


def plan_post_visit(db: Session, v: Visit, *, actor: str = "system") -> list[FollowupTask]:
    """Called on discharge / end of camp visit."""
    base = v.discharged_at or v.started_at
    out = [
        FollowupTask(task_type="post_visit_checkin", patient_id=v.patient_id, visit_id=v.id, channel="sms",
                     due_at=base + timedelta(days=2), message_template="post_visit_checkin")
    ]
    if v.next_appointment_at:
        out.append(
            FollowupTask(task_type="appointment_reminder", patient_id=v.patient_id, visit_id=v.id, channel="sms",
                         due_at=v.next_appointment_at - timedelta(hours=24),
                         message_template="appointment_reminder")
        )
    for t in out:
        db.add(t)
    audit.record(db, actor=actor, action="followup.plan", entity_type="visit", entity_id=v.id,
                 detail={"tasks": len(out)})
    return out
