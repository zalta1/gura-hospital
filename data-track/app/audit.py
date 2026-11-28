"""Append-only audit trail. Call `record()` inside the same transaction as the change."""
from sqlalchemy.orm import Session

from .models import AuditLog


def record(
    db: Session,
    *,
    actor: str,
    action: str,
    entity_type: str,
    entity_id: str | None = None,
    detail: dict | None = None,
    actor_role: str | None = None,
) -> AuditLog:
    row = AuditLog(
        actor=actor,
        actor_role=actor_role,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        detail=detail,
    )
    db.add(row)
    return row
