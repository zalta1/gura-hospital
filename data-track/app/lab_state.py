"""Lab status state machine — the "Uber for labs" core.

    ordered → sample_taken → in_lab → processing → ready → collected
                 (any pre-ready state) → cancelled

Rules
* Only the next step is allowed (no skipping) so every hand-off has a timestamp.
* `cancelled` is allowed until `ready`.
* Every transition writes a LabStatusHistory row + an audit row.
* "Stuck" = time in the current stage exceeds that stage's limit (scaled by
  STUCK_SCALE, halved for urgent orders). `ready` that is never collected is flagged too.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from . import audit
from .config import settings
from .models import LabOrder, LabStatusHistory, utcnow

STATUSES = ["ordered", "sample_taken", "in_lab", "processing", "ready", "collected"]
TERMINAL = {"collected", "cancelled"}
NEXT = {a: b for a, b in zip(STATUSES, STATUSES[1:])}

# Human labels + where the patient should go / who can answer, per stage.
STAGE_INFO = {
    "ordered": ("Ordered", "Agizo limetolewa", "Phlebotomy / sample collection"),
    "sample_taken": ("Sample taken", "Sampuli imechukuliwa", "Sample transport desk"),
    "in_lab": ("In the lab", "Iko maabara", "Laboratory reception"),
    "processing": ("Being processed", "Inachakatwa", "Laboratory bench"),
    "ready": ("Result ready", "Matokeo yako tayari", "Results desk"),
    "collected": ("Collected", "Yamechukuliwa", "—"),
    "cancelled": ("Cancelled", "Imeghairiwa", "Reception"),
}

# Minutes a sample may sit in a stage before we raise the red flag.
# `processing` uses the test's own expected turnaround instead.
STAGE_LIMIT_MIN = {
    "ordered": 60,  # patient should be sampled within the hour
    "sample_taken": 45,  # transport to lab
    "in_lab": 60,  # waiting to be picked up by a technologist
    "ready": 24 * 60,  # result should be collected within a day
}


class TransitionError(ValueError):
    pass


def stage_limit_minutes(order: LabOrder) -> int | None:
    if order.status in TERMINAL:
        return None
    base = (
        max(30, order.test.expected_minutes)
        if order.status == "processing"
        else STAGE_LIMIT_MIN[order.status]
    )
    if order.priority == "urgent":
        base = max(15, base // 2)
    return max(1, int(base * settings.stuck_scale))


@dataclass
class Health:
    stuck: bool
    minutes_in_stage: int
    limit_minutes: int | None
    reason: str | None


def health(order: LabOrder, now: datetime | None = None) -> Health:
    now = now or utcnow()
    mins = int((now - order.status_updated_at).total_seconds() // 60)
    limit = stage_limit_minutes(order)
    if limit is None or mins <= limit:
        return Health(False, mins, limit, None)
    label = STAGE_INFO[order.status][0]
    if order.status == "ready":
        reason = f"Result ready for {_fmt(mins)} but not collected"
    else:
        reason = f"'{label}' for {_fmt(mins)} (expected within {_fmt(limit)}) — no update"
    return Health(True, mins, limit, reason)


def _fmt(minutes: int) -> str:
    h, m = divmod(minutes, 60)
    if h >= 48:
        return f"{h // 24}d {h % 24}h"
    return f"{h}h {m:02d}m" if h else f"{m}m"


def eta(order: LabOrder, now: datetime | None = None) -> datetime | None:
    """Best estimate of when the result is ready (None once ready/terminal)."""
    now = now or utcnow()
    if order.status in TERMINAL or order.status == "ready":
        return None
    return max(order.expected_ready_at or now, now) if order.expected_ready_at else None


def create_order(
    db: Session, order: LabOrder, *, actor: str, actor_role: str | None = None, at: datetime | None = None
) -> LabOrder:
    at = at or utcnow()
    order.status = "ordered"
    order.ordered_at = at
    order.status_updated_at = at
    order.current_desk = STAGE_INFO["ordered"][2]
    if order.expected_ready_at is None:
        order.expected_ready_at = at + timedelta(minutes=order.test.expected_minutes)
    db.add(order)
    db.flush()
    db.add(
        LabStatusHistory(
            order_id=order.id, from_status=None, to_status="ordered", changed_at=at,
            changed_by=actor, desk=order.current_desk,
        )
    )
    audit.record(db, actor=actor, actor_role=actor_role, action="lab.create",
                 entity_type="lab_order", entity_id=order.id,
                 detail={"order_no": order.order_no, "test": order.test_code})
    return order


def advance(
    db: Session,
    order: LabOrder,
    to_status: str,
    *,
    actor: str,
    actor_role: str | None = None,
    note: str | None = None,
    at: datetime | None = None,
    result_flag: str | None = None,
) -> LabOrder:
    at = at or utcnow()
    cur = order.status
    if cur in TERMINAL:
        raise TransitionError(f"Order is already {cur}")
    if to_status == "cancelled":
        if cur in ("ready", "collected"):
            raise TransitionError("Cannot cancel a result that is already ready")
    elif NEXT.get(cur) != to_status:
        allowed = NEXT.get(cur)
        raise TransitionError(f"Cannot go {cur} → {to_status}; next valid step is {allowed}")
    if at < order.status_updated_at:
        raise TransitionError("Timestamp is earlier than the previous update")

    order.status = to_status
    order.status_updated_at = at
    order.current_desk = STAGE_INFO[to_status][2]
    if to_status == "ready" and result_flag:
        order.result_flag = result_flag
    db.add(
        LabStatusHistory(
            order_id=order.id, from_status=cur, to_status=to_status, changed_at=at,
            changed_by=actor, desk=order.current_desk, note=note,
        )
    )
    audit.record(db, actor=actor, actor_role=actor_role, action="lab.status_change",
                 entity_type="lab_order", entity_id=order.id,
                 detail={"order_no": order.order_no, "from": cur, "to": to_status, "note": note})
    return order


def timeline(order: LabOrder) -> list[dict]:
    """Per-step timeline for UIs: done / current / upcoming, with timestamps."""
    reached = {h.to_status: h for h in order.history}
    steps = []
    for s in STATUSES:
        h = reached.get(s)
        steps.append(
            {
                "status": s,
                "label": STAGE_INFO[s][0],
                "label_sw": STAGE_INFO[s][1],
                "state": "current" if s == order.status else ("done" if h else "upcoming"),
                "at": h.changed_at if h else None,
                "by": h.changed_by if h else None,
            }
        )
    if order.status == "cancelled":
        for st in steps:
            if st["state"] == "current":
                st["state"] = "upcoming"
    return steps
