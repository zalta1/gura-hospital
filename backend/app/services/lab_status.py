"""Lab order state machine, stuck detection and patient-facing labels.

No clinical values or interpretation live here: only workflow status.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.db.models import LabOrder, LabPriority, LabStatus, LabStatusHistory

FINAL_STATUSES = {LabStatus.released, LabStatus.cancelled}

_FORWARD = {
    LabStatus.ordered: LabStatus.sample_collected,
    LabStatus.sample_collected: LabStatus.in_lab,
    LabStatus.in_lab: LabStatus.resulted,
    LabStatus.resulted: LabStatus.released,
}

# Hours allowed in a status before the lab is "stuck". Urgent labs get half.
STUCK_THRESHOLD_HOURS: dict[LabStatus, float] = {
    LabStatus.ordered: 4,
    LabStatus.sample_collected: 2,
    LabStatus.in_lab: 24,
    LabStatus.resulted: 4,  # result ready but never released to the patient
}

PATIENT_LABELS: dict[LabStatus, str] = {
    LabStatus.ordered: "Test ordered",
    LabStatus.sample_collected: "Sample taken",
    LabStatus.in_lab: "Being processed",
    LabStatus.resulted: "Result ready, waiting for doctor review",
    LabStatus.released: "Ready: please collect / see your doctor",
    LabStatus.cancelled: "Cancelled, contact reception",
}


def as_utc(dt: datetime) -> datetime:
    """SQLite returns naive datetimes; treat them as UTC."""
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def allowed_transitions(current: LabStatus) -> set[LabStatus]:
    if current in FINAL_STATUSES:
        return set()
    return {_FORWARD[current], LabStatus.cancelled}


def can_transition(current: LabStatus, target: LabStatus) -> bool:
    return target in allowed_transitions(current)


def transition(
    db: Session,
    lab: LabOrder,
    to_status: LabStatus,
    changed_by: str,
    reason: str | None = None,
    at: datetime | None = None,
) -> LabStatusHistory:
    to_status = LabStatus(to_status)
    if not can_transition(lab.status, to_status):
        raise AppError(f"Illegal lab transition: {lab.status.value} -> {to_status.value}.", 409)
    at = at or datetime.now(timezone.utc)
    entry = LabStatusHistory(
        organization_id=lab.organization_id,
        lab_order_id=lab.id,
        from_status=lab.status,
        to_status=to_status,
        changed_by=changed_by,
        reason=reason,
        changed_at=at,
        is_synthetic=lab.is_synthetic,
    )
    lab.status = to_status
    lab.status_changed_at = at
    db.add(entry)
    db.flush()
    return entry


def hours_in_status(lab: LabOrder, now: datetime | None = None) -> float:
    now = as_utc(now or datetime.now(timezone.utc))
    return max(0.0, (now - as_utc(lab.status_changed_at)).total_seconds() / 3600)


def threshold_hours(lab: LabOrder) -> float | None:
    base = STUCK_THRESHOLD_HOURS.get(lab.status)
    if base is None:
        return None
    return base / 2 if lab.priority == LabPriority.urgent else base


def is_stuck(lab: LabOrder, now: datetime | None = None) -> dict:
    hours = hours_in_status(lab, now)
    threshold = threshold_hours(lab)
    return {
        "stuck": threshold is not None and hours >= threshold,
        "hours_in_status": round(hours, 2),
        "threshold_hours": threshold,
    }


def stuck_labs(db: Session, organization_id, now: datetime | None = None) -> list[LabOrder]:
    """Stuck labs in the org, oldest status change first."""
    candidates = db.scalars(
        select(LabOrder)
        .where(
            LabOrder.organization_id == organization_id,
            LabOrder.status.notin_(FINAL_STATUSES),
        )
        .order_by(LabOrder.status_changed_at.asc())
    ).all()
    return [lab for lab in candidates if is_stuck(lab, now)["stuck"]]


def history(db: Session, lab: LabOrder) -> list[LabStatusHistory]:
    return list(
        db.scalars(
            select(LabStatusHistory)
            .where(LabStatusHistory.lab_order_id == lab.id)
            .order_by(LabStatusHistory.changed_at.asc())
        ).all()
    )
