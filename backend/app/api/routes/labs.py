from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents.context import SessionContext
from app.api.deps import get_current_context, require_roles
from app.api.schemas_p1 import LabTransitionRequest
from app.core.errors import AppError
from app.db.models import LabOrder, Patient, Role
from app.db.session import get_db
from app.services import lab_status
from app.services.actor import STAFF_ROLES, actor_name
from app.services.phone import normalize_phone

router = APIRouter(prefix="/labs", tags=["labs"])


def _patient_out(p: Patient) -> dict:
    return {"id": str(p.id), "name": f"{p.first_name} {p.last_name}", "hospital_id": p.mrn}


def lab_out(db: Session, lab: LabOrder, staff_view: bool) -> dict:
    stuck = lab_status.is_stuck(lab)
    out = {
        "id": str(lab.id),
        "test_code": lab.test_code,
        "test_name": lab.test_name,
        "status": lab.status.value,
        "status_label": lab_status.PATIENT_LABELS[lab.status],
        "priority": lab.priority.value,
        "status_changed_at": lab_status.as_utc(lab.status_changed_at).isoformat(),
        **stuck,
        "history": [
            {
                "from_status": h.from_status.value if h.from_status else None,
                "to_status": h.to_status.value,
                "changed_at": lab_status.as_utc(h.changed_at).isoformat(),
                "changed_by": h.changed_by,
            }
            for h in lab_status.history(db, lab)
        ],
    }
    if staff_view:
        out["patient_id"] = str(lab.patient_id)
        out["notes"] = lab.notes
    return out


def _labs_for(db: Session, ctx: SessionContext, patient_id=None) -> list[LabOrder]:
    q = select(LabOrder).where(LabOrder.organization_id == ctx.organization_id)
    if patient_id is not None:
        q = q.where(LabOrder.patient_id == patient_id)
    return list(db.scalars(q.order_by(LabOrder.status_changed_at.desc()).limit(100)).all())


@router.get("/status")
def labs_status(
    hospital_id: str | None = Query(default=None),
    phone: str | None = Query(default=None),
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(get_current_context),
) -> dict:
    if ctx.role == Role.patient:
        # Patients only ever see their own labs; query params are ignored.
        patient = db.get(Patient, ctx.patient_id) if ctx.patient_id else None
        if not patient or patient.organization_id != ctx.organization_id:
            raise AppError("Patient not found.", 404)
        return {
            "patient": _patient_out(patient),
            "labs": [lab_out(db, lab, staff_view=False) for lab in _labs_for(db, ctx, patient.id)],
        }

    if ctx.role not in STAFF_ROLES:
        raise AppError("Insufficient role.", 403)

    if not hospital_id and not phone:
        return {"patient": None, "labs": [lab_out(db, lab, staff_view=True) for lab in _labs_for(db, ctx)]}

    q = select(Patient).where(Patient.organization_id == ctx.organization_id)
    if hospital_id:
        q = q.where(Patient.mrn == hospital_id.strip())
    if phone:
        q = q.where(Patient.phone == normalize_phone(phone))
    patient = db.scalars(q.limit(1)).first()
    if not patient:
        raise AppError("Patient not found.", 404)
    return {
        "patient": _patient_out(patient),
        "labs": [lab_out(db, lab, staff_view=True) for lab in _labs_for(db, ctx, patient.id)],
    }


@router.get("/stuck")
def labs_stuck(
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES)),
) -> dict:
    return {"labs": [lab_out(db, lab, staff_view=True) for lab in lab_status.stuck_labs(db, ctx.organization_id)]}


@router.post("/{lab_id}/transition")
def labs_transition(
    lab_id: UUID,
    body: LabTransitionRequest,
    db: Session = Depends(get_db),
    ctx: SessionContext = Depends(require_roles(*STAFF_ROLES)),
) -> dict:
    lab = db.get(LabOrder, lab_id)
    if not lab or lab.organization_id != ctx.organization_id:
        raise AppError("Lab order not found.", 404)
    lab_status.transition(db, lab, body.to_status, actor_name(db, ctx), reason=body.reason)
    return lab_out(db, lab, staff_view=True)
