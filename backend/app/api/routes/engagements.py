"""Patient engagements: send staff-approved messages via the SMS adapter, plus a dev-only inbound simulator.

Handoff with the approval queue:
  1. POST /followup-messages            -> pending message + review item (returns approval_id)
  2. POST /reviews/{approval_id}/approve -> staff approval recorded (message status "approved")
  3. POST /engagements                  -> sends only if step 2 happened for this patient/message
"""

from __future__ import annotations

from typing import NoReturn
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents.context import SessionContext
from app.api.deps import require_roles
from app.api.schemas import EngagementCreateRequest, InboundSmsRequest
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.rate_limit import limiter
from app.db.models import (
    AgentAction,
    AuditLog,
    ConsentRecord,
    FollowUpMessage,
    NotificationLog,
    Patient,
    PatientResponse,
    ReviewStatus,
    Role,
)
from app.db.session import get_db
from app.messaging.service import (
    OPT_IN_KEYWORDS,
    OPT_OUT_KEYWORDS,
    SMS_CONSENT_PURPOSE,
    numbers_match,
    patient_phone,
    record_inbound,
    send_sms,
    serialize_log,
    sms_opted_out,
)

router = APIRouter(tags=["engagements"])

STAFF_ROLES = (Role.physician, Role.staff, Role.admin)
SENDER_ROLES = (Role.physician, Role.staff, Role.admin, Role.service_account)


def _audit(db: Session, ctx: SessionContext, action: str, resource_id: str | None, detail: str) -> None:
    db.add(
        AuditLog(
            organization_id=ctx.organization_id,
            user_id=ctx.user_id,
            action=action,
            resource_type="engagement",
            resource_id=resource_id,
            detail=detail[:2000],
        )
    )


def _blocked(db: Session, ctx: SessionContext, body: EngagementCreateRequest, reason: str, code: int) -> NoReturn:
    """Record the refused request in the audit log (committed), then return an error. Nothing is sent."""
    _audit(
        db,
        ctx,
        "engagement_blocked",
        str(body.approval_id),
        f"{reason} patient_id={body.patient_id} channel={body.channel}",
    )
    db.commit()
    raise AppError(reason, code)


@router.post("/engagements", response_model=None)
def create_engagement(
    body: EngagementCreateRequest,
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*SENDER_ROLES)),
) -> dict | JSONResponse:
    settings = get_settings()
    limiter.check(
        f"engagement:user:{ctx.user_id}",
        limit=settings.engagement_rate_limit_per_minute,
        window_seconds=60,
    )

    # 1. Locate the approval and confirm it was granted.
    action = db.get(AgentAction, body.approval_id)
    if action is None or action.organization_id != ctx.organization_id:
        _blocked(db, ctx, body, "Approval not found.", 404)
    if action.tool_name != "send_patient_message":
        _blocked(db, ctx, body, "Approval is not for a patient message.", 422)
    if action.review_status != ReviewStatus.approved:
        _blocked(
            db,
            ctx,
            body,
            f"Approval is {action.review_status.value}; message not sent.",
            403,
        )

    # 2. Confirm the approval applies to this exact patient and message.
    message_id = action.arguments.get("message_id") if isinstance(action.arguments, dict) else None
    msg: FollowUpMessage | None = None
    if message_id:
        try:
            msg = db.scalar(
                select(FollowUpMessage)
                .where(
                    FollowUpMessage.organization_id == ctx.organization_id,
                    FollowUpMessage.id == UUID(str(message_id)),
                )
                .with_for_update()  # Serialize concurrent sends of the same message (Postgres).
            )
        except (ValueError, TypeError):
            msg = None
    if msg is None:
        _blocked(db, ctx, body, "Approval is not linked to a message.", 422)
    if msg.patient_id != body.patient_id:
        _blocked(db, ctx, body, "Approval does not apply to this patient.", 422)
    if body.message is not None and body.message.strip() != msg.body.strip():
        _blocked(db, ctx, body, "Message text differs from the approved message.", 422)
    if msg.status == "sent":
        _blocked(db, ctx, body, "This approved message has already been sent.", 409)
    if msg.status not in ("approved", "failed"):  # "failed" = earlier delivery attempt; retry allowed.
        _blocked(db, ctx, body, f"Message is {msg.status}; not sent.", 403)

    # 3. Patient contact and consent rules.
    patient = db.scalar(
        select(Patient).where(Patient.organization_id == ctx.organization_id, Patient.id == body.patient_id)
    )
    if patient is None:
        _blocked(db, ctx, body, "Patient not found.", 404)
    to = patient_phone(patient)
    if not to:
        _blocked(db, ctx, body, "Patient has no phone number on file.", 422)
    if sms_opted_out(db, ctx.organization_id, patient.id):
        _blocked(db, ctx, body, "Patient has opted out of SMS.", 403)

    # 4. Per-patient rate limit, so a patient is never flooded.
    limiter.check(
        f"engagement:patient:{patient.id}",
        limit=settings.engagement_patient_rate_limit_per_minute,
        window_seconds=60,
    )

    # 5. Send via the configured adapter and log the outcome.
    log = send_sms(
        db,
        organization_id=ctx.organization_id,
        patient_id=patient.id,
        to=to,
        body=msg.body,
        followup_message_id=msg.id,
        plan_id=msg.plan_id,
        approval_id=action.id,
        user_id=ctx.user_id,
    )
    if log.status == "sent":
        msg.status = "sent"
        msg.sent_at = log.created_at
    else:
        msg.status = "failed"
    _audit(db, ctx, f"engagement_{log.status}", str(log.id), f"approval_id={action.id} message_id={msg.id}")

    result = {
        "engagement_id": str(log.id),
        "status": log.status,
        "channel": log.channel,
        "patient_id": str(patient.id),
        "approval_id": str(action.id),
        "message_id": str(msg.id),
        "provider": log.provider,
        "provider_message_id": log.provider_message_id,
        "error": log.error_message,
        "created_at": log.created_at.isoformat(),
    }
    if log.status != "sent":
        # Committed by get_db (no exception raised), so the failure stays in the log.
        return JSONResponse(result, status_code=502)
    return result


@router.get("/engagements")
def list_engagements(
    patient_id: UUID | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES)),
) -> dict:
    stmt = select(NotificationLog).where(NotificationLog.organization_id == ctx.organization_id)
    if patient_id is not None:
        stmt = stmt.where(NotificationLog.patient_id == patient_id)
    rows = db.scalars(stmt.order_by(NotificationLog.created_at.desc()).limit(limit)).all()
    return {"items": [serialize_log(r) for r in rows]}


@router.post("/engagements/inbound")
def simulate_inbound_reply(
    body: InboundSmsRequest,
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*SENDER_ROLES)),
) -> dict:
    """DEV ONLY: simulate a patient replying by SMS. Disabled in production/staging."""
    if not get_settings().sms_simulator_active:
        raise AppError("Not found.", 404)

    # Match the sender's number to a patient in this organization.
    if body.patient_id is not None:
        patient = db.scalar(
            select(Patient).where(Patient.organization_id == ctx.organization_id, Patient.id == body.patient_id)
        )
        if patient is None or not numbers_match(patient_phone(patient), body.from_number):
            raise AppError("No patient with this id and phone number.", 404)
    else:
        candidates = db.scalars(select(Patient).where(Patient.organization_id == ctx.organization_id)).all()
        matches = [p for p in candidates if numbers_match(patient_phone(p), body.from_number)]
        if not matches:
            raise AppError("No patient matches this phone number.", 404)
        if len(matches) > 1:
            raise AppError("Several patients share this number; pass patient_id.", 409)
        patient = matches[0]

    # Thread the reply to the latest message we sent this patient, if any.
    last_out = db.scalar(
        select(NotificationLog)
        .where(
            NotificationLog.organization_id == ctx.organization_id,
            NotificationLog.patient_id == patient.id,
            NotificationLog.direction == "outbound",
            NotificationLog.status == "sent",
        )
        .order_by(NotificationLog.created_at.desc())
        .limit(1)
    )
    text = body.message.strip()
    log = record_inbound(
        db,
        organization_id=ctx.organization_id,
        patient_id=patient.id,
        from_number=body.from_number,
        body=text,
        followup_message_id=last_out.followup_message_id if last_out else None,
        plan_id=last_out.plan_id if last_out else None,
    )
    response = PatientResponse(
        organization_id=ctx.organization_id,
        patient_id=patient.id,
        plan_id=last_out.plan_id if last_out else None,
        body=text,
    )
    db.add(response)

    keyword = text.upper()
    consent_change: str | None = None
    if keyword in OPT_OUT_KEYWORDS or keyword in OPT_IN_KEYWORDS:
        granted = keyword in OPT_IN_KEYWORDS
        db.add(
            ConsentRecord(
                organization_id=ctx.organization_id,
                patient_id=patient.id,
                purpose=SMS_CONSENT_PURPOSE,
                granted=granted,
            )
        )
        consent_change = "opted_in" if granted else "opted_out"
    db.flush()

    return {
        "engagement_id": str(log.id),
        "status": log.status,
        "direction": log.direction,
        "channel": log.channel,
        "patient_id": str(patient.id),
        "response_id": str(response.id),
        "in_reply_to": str(last_out.id) if last_out else None,
        "consent_change": consent_change,
        "created_at": log.created_at.isoformat(),
    }
