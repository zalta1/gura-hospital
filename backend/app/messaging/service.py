"""Messaging service: delivers staff-approved EngagementLog rows through the configured provider.

EngagementLog (PR #2) is the single source of truth: delivery outcome is written back onto the
engagement (status -> sent, provider_message_id, sent_at) or, on failure, it stays `approved` with
`delivery_error` set so the scheduler / POST /engagements/{id}/send can retry.
Provider errors are caught; they never crash the API or the scheduler. Nothing here sends a
message that has not been approved by staff.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.encryption import decrypt_if_configured
from app.db.models import (
    ConsentRecord,
    EngagementChannel,
    EngagementDirection,
    EngagementLog,
    EngagementStatus,
    Patient,
)
from app.messaging.base import SmsProvider, SmsProviderError
from app.messaging.fake import FakeSmsProvider

logger = logging.getLogger(__name__)

SMS_CONSENT_PURPOSE = "sms_messaging"
OPT_OUT_KEYWORDS = {"STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"}
OPT_IN_KEYWORDS = {"START", "UNSTOP"}
# Text channels the provider can deliver. call / in_person are done by staff, not dispatched.
DISPATCH_CHANNELS = {EngagementChannel.sms, EngagementChannel.whatsapp}


def get_sms_provider() -> SmsProvider:
    settings = get_settings()
    name = (settings.sms_provider or "fake").lower().strip()
    if name == "fake":
        return FakeSmsProvider(fail=settings.fake_sms_force_failure)
    raise SmsProviderError(f"Unknown SMS provider '{name}'.")


def patient_phone(patient: Patient | None) -> str | None:
    if patient is None:
        return None
    phone = decrypt_if_configured(patient.phone)
    return phone.strip() if phone and phone.strip() else None


def sms_opted_out(db: Session, organization_id: UUID, patient_id: UUID) -> bool:
    """True if the patient's most recent SMS consent record is a withdrawal (e.g. replied STOP)."""
    latest = db.scalar(
        select(ConsentRecord)
        .where(
            ConsentRecord.organization_id == organization_id,
            ConsentRecord.patient_id == patient_id,
            ConsentRecord.purpose == SMS_CONSENT_PURPOSE,
        )
        .order_by(ConsentRecord.recorded_at.desc())
        .limit(1)
    )
    return latest is not None and not latest.granted


def apply_inbound_keywords(db: Session, engagement: EngagementLog) -> None:
    """A STOP reply opts the patient out of SMS; START opts back in (audited as ConsentRecord)."""
    if engagement.patient_id is None or engagement.direction != EngagementDirection.inbound:
        return
    keyword = (engagement.message or "").strip().upper()
    if keyword in OPT_OUT_KEYWORDS or keyword in OPT_IN_KEYWORDS:
        db.add(
            ConsentRecord(
                organization_id=engagement.organization_id,
                patient_id=engagement.patient_id,
                purpose=SMS_CONSENT_PURPOSE,
                granted=keyword in OPT_IN_KEYWORDS,
                notes=f"Patient replied {keyword} (engagement {engagement.id}).",
            )
        )
        db.flush()


def is_dispatchable(engagement: EngagementLog) -> bool:
    return (
        engagement.direction == EngagementDirection.outbound
        and engagement.status == EngagementStatus.approved
        and engagement.channel in DISPATCH_CHANNELS
    )


def dispatch_engagement(db: Session, engagement: EngagementLog) -> EngagementLog:
    """Send one APPROVED outbound engagement and record the outcome on it. Never raises on provider errors."""
    if not is_dispatchable(engagement):
        return engagement
    settings = get_settings()
    engagement.delivery_attempts = (engagement.delivery_attempts or 0) + 1
    engagement.provider = (settings.sms_provider or "fake").lower().strip()

    patient = db.get(Patient, engagement.patient_id) if engagement.patient_id else None
    to = patient_phone(patient)
    if patient is None:
        engagement.delivery_error = "Engagement has no patient to send to."
    elif not to:
        engagement.delivery_error = "Patient has no phone number on file."
    elif sms_opted_out(db, engagement.organization_id, patient.id):
        engagement.delivery_error = "Patient has opted out of SMS."
    else:
        try:
            provider = get_sms_provider()
            engagement.provider = provider.name
            result = provider.send(to=to, body=engagement.message, sender=settings.sms_sender_id)
            engagement.status = EngagementStatus.sent
            engagement.provider_message_id = result.provider_message_id
            engagement.sent_at = datetime.now(timezone.utc)
            engagement.delivery_error = None
        except Exception as exc:  # Provider outages must never crash the API or the scheduler.
            logger.warning("Engagement %s send failed via %s: %s", engagement.id, engagement.provider, exc)
            engagement.delivery_error = str(exc)[:1000] or exc.__class__.__name__
    db.flush()
    return engagement


def dispatch_pending(db: Session, max_attempts: int | None = None) -> int:
    """Retry approved-but-unsent outbound engagements (scheduler hook). Returns how many were sent."""
    limit = max_attempts if max_attempts is not None else get_settings().engagement_max_delivery_attempts
    rows = db.scalars(
        select(EngagementLog).where(
            EngagementLog.status == EngagementStatus.approved,
            EngagementLog.direction == EngagementDirection.outbound,
            EngagementLog.channel.in_(list(DISPATCH_CHANNELS)),
        )
    ).all()
    sent = 0
    for engagement in rows:
        if (engagement.delivery_attempts or 0) >= limit:
            continue
        dispatch_engagement(db, engagement)
        if engagement.status == EngagementStatus.sent:
            sent += 1
    return sent
