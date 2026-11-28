"""Who is acting: role groups and a human-readable actor label for audit columns."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.agents.context import SessionContext
from app.db.models import Role, User

STAFF_ROLES = (Role.staff, Role.physician, Role.admin)

# Kenya has no DST; "today" for date validation is Nairobi's today.
NAIROBI = timezone(timedelta(hours=3), "Africa/Nairobi")


def nairobi_today() -> date:
    return datetime.now(NAIROBI).date()


def actor_name(db: Session, ctx: SessionContext) -> str:
    """`Full Name (role)` for staff; `patient:<id>` for patient tokens (which may have no User row)."""
    if ctx.role == Role.patient:
        return f"patient:{ctx.patient_id}"
    user = db.get(User, ctx.user_id)
    return f"{user.full_name} ({ctx.role.value})" if user else f"{ctx.role.value}:{ctx.user_id}"
