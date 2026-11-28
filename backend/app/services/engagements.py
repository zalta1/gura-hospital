"""Engagement approval: staff decide; nothing is sent from here (Person 2 sends approved rows)."""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.db.models import AgentAction, EngagementLog, EngagementStatus, ReviewStatus

REVIEW_TOOL_NAME = "outbound_engagement"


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
    return engagement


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
