"""AI helper endpoints. Drafts and logistics explanations only: nothing is booked or sent here."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.agents.context import SessionContext
from app.api.deps import require_roles
from app.api.schemas_p1 import ExplainStatusRequest, ParseBookingRequest
from app.core.errors import AppError
from app.db.models import LabOrder, Role
from app.db.session import get_db
from app.services import ai
from app.services.actor import STAFF_ROLES

router = APIRouter(prefix="/ai", tags=["ai"])


@router.post("/parse-booking")
def parse_booking(
    body: ParseBookingRequest,
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES, Role.patient)),
) -> dict:
    """Turn free text into a booking draft for staff review / POST /bookings. Never books."""
    draft = ai.parse_booking(body.text)
    out = draft.model_dump(mode="json")
    out["needs_staff_review"] = True
    return out


@router.post("/explain-status")
def explain_status(
    body: ExplainStatusRequest,
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES, Role.patient)),
) -> dict:
    lab = db.get(LabOrder, body.lab_id)
    if not lab or lab.organization_id != ctx.organization_id:
        raise AppError("Lab order not found.", 404)
    if ctx.role == Role.patient and lab.patient_id != ctx.patient_id:
        # Same message as a missing lab: patients cannot probe other patients' lab ids.
        raise AppError("Lab order not found.", 404)
    explanation, source = ai.explain_status(lab)
    return {"lab_id": str(lab.id), "status": lab.status.value, "explanation": explanation, "source": source}
