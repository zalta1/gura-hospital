from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.agents.context import SessionContext
from app.api.deps import require_roles
from app.api.schemas_p1 import EngagementCreate, EngagementDecision
from app.core.errors import AppError
from app.db.models import (
    AgentAction,
    BookingRequest,
    EngagementDirection,
    EngagementLog,
    EngagementStatus,
    LabOrder,
    Patient,
    ReferralEvent,
    ReviewStatus,
)
from app.db.session import get_db
from app.services import engagements as engagement_service
from app.services.actor import STAFF_ROLES, actor_name
from app.services.lab_status import as_utc

router = APIRouter(prefix="/engagements", tags=["engagements"])

_RELATED_MODELS = {"lab": LabOrder, "booking": BookingRequest, "referral": ReferralEvent}


def engagement_out(e: EngagementLog, review_action_id: UUID | None = None) -> dict:
    out = {
        "id": str(e.id),
        "patient_id": str(e.patient_id) if e.patient_id else None,
        "related_type": e.related_type,
        "related_id": str(e.related_id) if e.related_id else None,
        "channel": e.channel.value,
        "direction": e.direction.value,
        "message": e.message,
        "status": e.status.value,
        "created_by": e.created_by,
        "approved_by": e.approved_by,
        "approved_at": as_utc(e.approved_at).isoformat() if e.approved_at else None,
        "is_synthetic": e.is_synthetic,
        "created_at": as_utc(e.created_at).isoformat(),
    }
    if review_action_id is not None:
        out["review_action_id"] = str(review_action_id)
    return out


@router.post("", status_code=status.HTTP_201_CREATED)
def create_engagement(
    body: EngagementCreate,
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES)),
) -> dict:
    patient_id = body.patient_id
    if body.related_id is not None:
        related = db.get(_RELATED_MODELS[body.related_type], body.related_id)
        if not related or related.organization_id != ctx.organization_id:
            raise AppError(f"Related {body.related_type} not found.", 404)
        if patient_id is None:
            patient_id = related.patient_id
        elif related.patient_id is not None and related.patient_id != patient_id:
            raise AppError(f"Related {body.related_type} belongs to a different patient.", 400)
    if patient_id is not None:
        patient = db.get(Patient, patient_id)
        if not patient or patient.organization_id != ctx.organization_id:
            raise AppError("Patient not found.", 404)

    outbound = body.direction == EngagementDirection.outbound
    actor = actor_name(db, ctx)
    engagement = EngagementLog(
        organization_id=ctx.organization_id,
        patient_id=patient_id,
        related_type=body.related_type,
        related_id=body.related_id,
        channel=body.channel,
        direction=body.direction,
        message=body.message,
        # Staff decide: outbound never goes anywhere until approved.
        status=EngagementStatus.pending_approval if outbound else EngagementStatus.received,
        created_by=actor,
    )
    db.add(engagement)
    db.flush()

    action_id = None
    if outbound:
        action = AgentAction(
            organization_id=ctx.organization_id,
            user_id=ctx.user_id,
            tool_name=engagement_service.REVIEW_TOOL_NAME,
            arguments={
                "engagement_id": str(engagement.id),
                "patient_id": str(patient_id) if patient_id else None,
                "related_type": body.related_type,
                "related_id": str(body.related_id) if body.related_id else None,
                "channel": body.channel.value,
                "message": body.message,
            },
            result_summary=f"Outbound {body.channel.value} to patient awaiting staff approval: {body.message[:120]}",
            review_status=ReviewStatus.pending_review,
        )
        db.add(action)
        db.flush()
        action_id = action.id
    return engagement_out(engagement, action_id)


@router.post("/{engagement_id}/approve")
def decide_engagement(
    engagement_id: UUID,
    body: EngagementDecision,
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES)),
) -> dict:
    engagement = db.get(EngagementLog, engagement_id)
    if not engagement or engagement.organization_id != ctx.organization_id:
        raise AppError("Engagement not found.", 404)
    engagement_service.decide(db, engagement, body.approve, actor_name(db, ctx), ctx.user_id)
    return engagement_out(engagement)
