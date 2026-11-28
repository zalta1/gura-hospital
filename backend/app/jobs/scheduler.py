from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import FollowUpMessage, FollowUpPlan, Patient
from app.messaging.service import patient_phone, send_sms


def process_due_followups(db: Session) -> int:
    """Send approved follow-ups whose scheduled_for is due, via the configured SMS adapter (fake by default).

    Each attempt is written to NotificationLog. A failed attempt marks the plan "failed" so it is
    not retried every minute (no message floods); staff can re-schedule it. Returns plans processed.
    """
    now = datetime.now(timezone.utc)
    plans = db.scalars(
        select(FollowUpPlan).where(
            FollowUpPlan.status == "approved",
            FollowUpPlan.scheduled_for.is_not(None),
            FollowUpPlan.scheduled_for <= now,
        )
    ).all()
    count = 0
    for plan in plans:
        msg = FollowUpMessage(
            organization_id=plan.organization_id,
            plan_id=plan.id,
            patient_id=plan.patient_id,
            body=plan.body,
            status="approved",
        )
        db.add(msg)
        db.flush()
        patient = db.get(Patient, plan.patient_id)
        log = send_sms(
            db,
            organization_id=plan.organization_id,
            patient_id=plan.patient_id,
            to=patient_phone(patient) if patient else None,
            body=plan.body,
            followup_message_id=msg.id,
            plan_id=plan.id,
            user_id=plan.created_by_user_id,
        )
        if log.status == "sent":
            msg.status = "sent"
            msg.sent_at = log.created_at
            plan.status = "sent"
        else:
            msg.status = "failed"
            plan.status = "failed"
        count += 1
    return count
