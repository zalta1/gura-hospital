"""Engagement approval: staff decide; only an approved engagement is dispatched (app/messaging, fake SMS)."""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import inspect, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.db.models import AgentAction, EngagementLog, EngagementStatus, ReviewStatus
from app.messaging import service as messaging

REVIEW_TOOL_NAME = "outbound_engagement"

_DELIVERY_COLUMNS = {
    "provider": "VARCHAR(40)",
    "provider_message_id": "VARCHAR(80)",
    "sent_at": "TIMESTAMP",
    "delivery_error": "TEXT",
    "delivery_attempts": "INTEGER DEFAULT 0",
}


def ensure_delivery_columns(engine: Engine) -> None:
    """Dev convenience: create_all never alters an existing engagement_logs table, so add the
    delivery columns to databases created before they existed. Idempotent; no-op if table missing."""
    insp = inspect(engine)
    if "engagement_logs" not in insp.get_table_names():
        return
    existing = {c["name"] for c in insp.get_columns("engagement_logs")}
    missing = [(n, t) for n, t in _DELIVERY_COLUMNS.items() if n not in existing]
    if not missing:
        return
    with engine.begin() as conn:
        for name, ddl in missing:
            if name == "sent_at" and engine.dialect.name == "postgresql":
                ddl = "TIMESTAMP WITH TIME ZONE"
            conn.execute(text(f"ALTER TABLE engagement_logs ADD COLUMN {name} {ddl}"))


def review_action_for(db: Session, engagement: EngagementLog) -> AgentAction | None:
    for action in db.scalars(
        select(AgentAction).where(
            AgentAction.organization_id == engagement.organization_id,
            AgentAction.tool_name == REVIEW_TOOL_NAME,
        )
    ):
        args = action.arguments if isinstance(action.arguments, dict) else {}
        if args.get("engagement_id") == str(engagement.id):
            return action
    return None


def decide(
    db: Session,
    engagement: EngagementLog,
    approve: bool,
    actor: str,
    reviewer_user_id: UUID | None,
    sync_review: bool = True,
) -> EngagementLog:
    if engagement.status != EngagementStatus.pending_approval:
        raise AppError(f"Engagement is already {engagement.status.value}.", 409)
    now = datetime.now(timezone.utc)
    engagement.status = EngagementStatus.approved if approve else EngagementStatus.rejected
    engagement.approved_by = actor
    engagement.approved_at = now
    if sync_review:
        action = review_action_for(db, engagement)
        if action and action.review_status == ReviewStatus.pending_review:
            action.review_status = ReviewStatus.approved if approve else ReviewStatus.rejected
            action.reviewed_by = reviewer_user_id
            action.reviewed_at = now
    db.flush()
    if approve:
        # Staff approved: hand it to the messaging service now. A provider failure leaves it
        # `approved` with delivery_error set; the scheduler or POST /engagements/{id}/send retries.
        messaging.dispatch_engagement(db, engagement)
    return engagement


def retry_send(db: Session, engagement: EngagementLog) -> EngagementLog:
    """Manual retry for an approved outbound engagement whose delivery failed."""
    if not messaging.is_dispatchable(engagement):
        raise AppError(f"Engagement is {engagement.status.value}; only approved outbound text messages can be sent.", 409)
    return messaging.dispatch_engagement(db, engagement)


def decide_from_review(db: Session, action: AgentAction, approve: bool, actor: str) -> None:
    """Called by /reviews approve/reject so both queues stay consistent."""
    args = action.arguments if isinstance(action.arguments, dict) else {}
    try:
        engagement_id = UUID(str(args.get("engagement_id")))
    except (ValueError, TypeError):
        return
    engagement = db.get(EngagementLog, engagement_id)
    if (
        engagement
        and engagement.organization_id == action.organization_id
        and engagement.status == EngagementStatus.pending_approval
    ):
        decide(db, engagement, approve, actor, None, sync_review=False)
