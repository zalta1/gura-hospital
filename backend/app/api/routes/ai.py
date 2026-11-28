"""AI helper endpoints. Drafts and logistics explanations only: nothing is booked or sent here."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.agents.context import SessionContext
from app.api.deps import require_roles
from app.api.schemas_p1 import ExplainStatusRequest, ParseBookingRequest
from app.core.errors import AppError
from app.ai_layer import rag, rules, workflows
from app.db.models import LabOrder, Role
from app.db.session import get_db
from app.services import ai
from app.services.actor import STAFF_ROLES, nairobi_today

router = APIRouter(prefix="/ai", tags=["ai"])

_AI_ROLES = (*STAFF_ROLES, Role.patient)
# rule_extract_booking fields merged into parse-booking additively (existing PR #2 keys always win).
_EXTRA_BOOKING_FIELDS = ("patient_name", "dob", "reason", "clinic", "preferred_time", "language", "urgency")


def _non_blank(v: str) -> str:
    v = (v or "").strip()
    if not v:
        raise ValueError("must not be empty")
    return v


class TextRequest(BaseModel):
    text: str = Field(max_length=2000)
    check_required = field_validator("text")(_non_blank)


class ExplainTestRequest(BaseModel):
    name: str = Field(max_length=200)
    language: str | None = Field(default=None, pattern="^(en|sw)$")
    check_required = field_validator("name")(_non_blank)


@router.post("/parse-booking")
def parse_booking(
    body: ParseBookingRequest,
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES, Role.patient)),
) -> dict:
    """Turn free text into a booking draft for staff review / POST /bookings. Never books."""
    draft = ai.parse_booking(body.text)
    out = draft.model_dump(mode="json")
    extra = rules.rule_extract_booking(body.text, nairobi_today())
    for key in _EXTRA_BOOKING_FIELDS:
        out.setdefault(key, extra.get(key))
    out["needs_staff_review"] = True
    return out


@router.post("/triage")
def triage(body: TextRequest, ctx: SessionContext = Depends(require_roles(*_AI_ROLES))) -> dict:
    """Deterministic emergency screen (EN + Kiswahili). Advice only; no alert is raised here."""
    return workflows.triage(body.text)


@router.post("/classify-checkin")
def classify_checkin(body: TextRequest, ctx: SessionContext = Depends(require_roles(*_AI_ROLES))) -> dict:
    """Post-visit reply -> better / same / worse / unknown. Emergency rules run first and always win."""
    return workflows.classify_checkin(body.text)


@router.post("/explain-test")
def explain_test(body: ExplainTestRequest, ctx: SessionContext = Depends(require_roles(*_AI_ROLES))) -> dict:
    """Test alias explainer (FBC = CBC = full blood count). What a test is for - never a result."""
    return workflows.explain_test(body.name, body.language)


@router.get("/knowledge/search")
def knowledge_search(
    q: str = Query(min_length=1, max_length=300),
    k: int = Query(default=4, ge=1, le=10),
    ctx: SessionContext = Depends(require_roles(*_AI_ROLES)),
) -> dict:
    """BM25 over knowledge-base/*.md sections. Hospital info only, never patient data."""
    return {"query": q, "results": rag.search(q, k)}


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
