from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from .. import audit, lab_state
from ..catalog import resolve_test
from ..deps import Actor, get_actor, get_db
from ..lab_service import to_status
from ..models import LabOrder, Patient
from ..schemas import (
    LabLookupOut,
    LabOrderCreate,
    LabStatusOut,
    LabStatusUpdate,
    PatientOut,
    TestResolveOut,
)
from .patients import build_search

router = APIRouter(prefix="/labs", tags=["labs"])

_LOAD = (joinedload(LabOrder.patient), joinedload(LabOrder.test), joinedload(LabOrder.history))


def _next_order_no(db: Session) -> str:
    n = db.scalar(select(func.count()).select_from(LabOrder)) or 0
    while True:
        n += 1
        no = f"LAB-{n:06d}"
        if not db.scalar(select(LabOrder.id).where(LabOrder.order_no == no)):
            return no


@router.get("/tests/resolve", response_model=TestResolveOut)
def resolve(q: str, db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    """'FBC' / 'full blood count' / 'kipimo cha damu' / typos -> canonical test + plain explanation."""
    t, conf, method = resolve_test(db, q)
    return TestResolveOut(
        query=q, code=t.code if t else None, name=t.name if t else None, confidence=conf, method=method,
        explanation=t.patient_explanation if t else None,
        explanation_sw=t.patient_explanation_sw if t else None,
    )


@router.get("/lookup", response_model=LabLookupOut)
def lookup(
    mrn: str | None = None,
    phone: str | None = None,
    name: str | None = None,
    dob: date | None = None,
    include_closed: bool = False,
    db: Session = Depends(get_db),
    _: Actor = Depends(get_actor),
):
    """'Where is my result?' - identify the patient, return every active order with its step,
    timestamps, desk, ETA, and a stuck flag. Reception, the AI and the patient view all use this."""
    res = build_search(db, mrn=mrn, phone=phone, name=name, dob=dob)
    if res.confidence in ("none", "ambiguous") or not res.matches:
        return LabLookupOut(confidence=res.confidence, patient=None, orders=[], message=res.hint)
    top = res.matches[0].patient
    stmt = select(LabOrder).options(*_LOAD).where(LabOrder.patient_id == top.id).order_by(LabOrder.ordered_at.desc())
    if not include_closed:
        stmt = stmt.where(LabOrder.status.notin_(["collected", "cancelled"]))
    orders = db.scalars(stmt).unique().all()
    return LabLookupOut(
        confidence=res.confidence,
        patient=PatientOut.model_validate(top),
        orders=[to_status(o) for o in orders],
        message=None if orders else "No active lab orders for this patient.",
    )


@router.post("/orders", response_model=LabStatusOut, status_code=201)
def create_order(body: LabOrderCreate, db: Session = Depends(get_db), actor: Actor = Depends(get_actor)):
    patient = None
    if body.patient_id:
        patient = db.get(Patient, body.patient_id)
    elif body.mrn:
        patient = db.scalar(select(Patient).where(func.upper(Patient.mrn) == body.mrn.upper()))
    if not patient:
        raise HTTPException(404, "Patient not found (give patient_id or mrn)")
    test, conf, method = resolve_test(db, body.test)
    if not test:
        raise HTTPException(422, f"Could not recognise test '{body.test}'. Try /labs/tests/resolve.")
    order = LabOrder(
        order_no=_next_order_no(db), patient_id=patient.id, visit_id=body.visit_id, test_code=test.code,
        ordered_name=body.test, ordered_by=body.ordered_by or actor.name, priority=body.priority, notes=body.notes,
    )
    order.test = test
    lab_state.create_order(db, order, actor=actor.name, actor_role=actor.role)
    db.commit()
    order = db.scalars(select(LabOrder).options(*_LOAD).where(LabOrder.id == order.id)).unique().one()
    return to_status(order)


@router.get("/orders/{order_ref}", response_model=LabStatusOut)
def get_order(order_ref: str, db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    """order_ref = internal id or LAB-xxxxxx number."""
    order = db.scalars(
        select(LabOrder).options(*_LOAD).where((LabOrder.id == order_ref) | (LabOrder.order_no == order_ref.upper()))
    ).unique().first()
    if not order:
        raise HTTPException(404, "Order not found")
    return to_status(order)


@router.post("/orders/{order_ref}/status", response_model=LabStatusOut)
def update_status(order_ref: str, body: LabStatusUpdate, db: Session = Depends(get_db),
                  actor: Actor = Depends(get_actor)):
    order = db.scalars(
        select(LabOrder).options(*_LOAD).where((LabOrder.id == order_ref) | (LabOrder.order_no == order_ref.upper()))
    ).unique().first()
    if not order:
        raise HTTPException(404, "Order not found")
    try:
        lab_state.advance(db, order, body.status, actor=actor.name, actor_role=actor.role,
                          note=body.note, result_flag=body.result_flag)
    except lab_state.TransitionError as e:
        raise HTTPException(409, str(e))
    db.commit()
    db.refresh(order)
    return to_status(order)


@router.get("/orders/{order_ref}/history")
def order_history(order_ref: str, db: Session = Depends(get_db), _: Actor = Depends(get_actor)):
    order = db.scalars(
        select(LabOrder).options(*_LOAD).where((LabOrder.id == order_ref) | (LabOrder.order_no == order_ref.upper()))
    ).unique().first()
    if not order:
        raise HTTPException(404, "Order not found")
    return [
        {"from": h.from_status, "to": h.to_status, "at": h.changed_at, "by": h.changed_by,
         "desk": h.desk, "note": h.note}
        for h in order.history
    ]
