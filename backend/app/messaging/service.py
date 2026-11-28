"""Messaging service: picks the configured provider, sends, and logs every message.

Every outbound attempt (sent or failed) and every inbound reply is written to
NotificationLog. Provider errors are caught and logged; they never propagate.
"""

from __future__ import annotations

import logging
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.encryption import decrypt_if_configured
from app.db.models import ConsentRecord, NotificationLog, Patient
from app.messaging.base import SmsProvider, SmsProviderError
from app.messaging.fake import FakeSmsProvider

logger = logging.getLogger(__name__)

SMS_CONSENT_PURPOSE = "sms_messaging"
OPT_OUT_KEYWORDS = {"STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"}
OPT_IN_KEYWORDS = {"START", "UNSTOP"}


def get_sms_provider() -> SmsProvider:
    settings = get_settings()
    name = (settings.sms_provider or "fake").lower().strip()
    if name == "fake":
        return FakeSmsProvider(fail=settings.fake_sms_force_failure)
    raise SmsProviderError(f"Unknown SMS provider '{name}'.")


def normalize_number(number: str | None) -> str:
    return "".join(c for c in (number or "") if c.isdigit())


def numbers_match(a: str | None, b: str | None) -> bool:
    """Compare phone numbers by digits; tolerate a missing country code (last 10 digits)."""
    da, db_ = normalize_number(a), normalize_number(b)
    if not da or not db_:
        return False
    if da == db_:
        return True
    return len(da) >= 10 and len(db_) >= 10 and da[-10:] == db_[-10:]


def patient_phone(patient: Patient) -> str | None:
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


def send_sms(
    db: Session,
    *,
    organization_id: UUID,
    patient_id: UUID,
    to: str | None,
    body: str,
    followup_message_id: UUID | None = None,
    plan_id: UUID | None = None,
    approval_id: UUID | None = None,
    user_id: UUID | None = None,
) -> NotificationLog:
    """Send one SMS through the configured provider and log the outcome. Never raises on provider errors."""
    settings = get_settings()
    log = NotificationLog(
        organization_id=organization_id,
        patient_id=patient_id,
        channel="sms",
        direction="outbound",
        body=body,
        to_number=to,
        from_number=settings.sms_sender_id,
        provider=(settings.sms_provider or "fake").lower().strip(),
        followup_message_id=followup_message_id,
        plan_id=plan_id,
        approval_id=approval_id,
        created_by_user_id=user_id,
    )

    if not to:
        log.status = "failed"
        log.error_message = "Patient has no phone number on file."
    elif sms_opted_out(db, organization_id, patient_id):
        log.status = "failed"
        log.error_message = "Patient has opted out of SMS."
    else:
        try:
            provider = get_sms_provider()
            log.provider = provider.name
            result = provider.send(to=to, body=body, sender=settings.sms_sender_id)
            log.status = "sent"
            log.provider_message_id = result.provider_message_id
        except Exception as exc:  # Provider outages must never crash the API or the scheduler.
            logger.warning("SMS send failed via provider %s: %s", log.provider, exc)
            log.status = "failed"
            log.error_message = str(exc)[:1000] or exc.__class__.__name__

    db.add(log)
    db.flush()
    return log


def record_inbound(
    db: Session,
    *,
    organization_id: UUID,
    patient_id: UUID,
    from_number: str,
    body: str,
    followup_message_id: UUID | None = None,
    plan_id: UUID | None = None,
) -> NotificationLog:
    """Log an inbound patient reply."""
    settings = get_settings()
    log = NotificationLog(
        organization_id=organization_id,
        patient_id=patient_id,
        channel="sms",
        direction="inbound",
        status="received",
        body=body,
        to_number=settings.sms_sender_id,
        from_number=from_number,
        provider=(settings.sms_provider or "fake").lower().strip(),
        followup_message_id=followup_message_id,
        plan_id=plan_id,
    )
    db.add(log)
    db.flush()
    return log


def serialize_log(log: NotificationLog) -> dict:
    return {
        "id": str(log.id),
        "patient_id": str(log.patient_id),
        "channel": log.channel,
        "direction": log.direction,
        "status": log.status,
        "body": log.body,
        "to_number": log.to_number,
        "from_number": log.from_number,
        "provider": log.provider,
        "provider_message_id": log.provider_message_id,
        "error": log.error_message,
        "followup_message_id": str(log.followup_message_id) if log.followup_message_id else None,
        "plan_id": str(log.plan_id) if log.plan_id else None,
        "approval_id": str(log.approval_id) if log.approval_id else None,
        "created_at": log.created_at.isoformat() if log.created_at else None,
    }
