"""Gura Care Track B (outreach journeys, alerts, health camps) — staff/physician/admin only.

Response JSON is camelCase and matches src/lib/trackb/types.ts. All channels are simulated; nothing is
sent to a real phone. See app/services/trackb.py.
"""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.agents.context import SessionContext
from app.api.deps import require_roles
from app.core.errors import AppError
from app.db.session import get_db
from app.services import trackb as svc
from app.services.actor import STAFF_ROLES, actor_name

router = APIRouter(prefix="/trackb", tags=["trackb"])
Staff = Depends(require_roles(*STAFF_ROLES))


class BodyIn(BaseModel):
    body: str = Field(default="", max_length=2000)


class ReasonIn(BaseModel):
    reason: str = Field(default="", max_length=300)


class ReplyIn(BaseModel):
    body: str = Field(max_length=2000)
    channel: Literal["sms", "voice", "email"] = "sms"


class KeypadIn(BaseModel):
    digit: str = Field(max_length=2)


class AssignIn(BaseModel):
    assignee: str = Field(default="", max_length=200)


class CampIn(BaseModel):
    name: str = Field(max_length=200)
    code: str = Field(max_length=40)
    location: str = Field(default="", max_length=200)
    heldOn: str = Field(max_length=40)


class CheckInIn(BaseModel):
    displayName: str = Field(max_length=200)
    phone: str = Field(default="", max_length=40)
    language: Literal["en", "sw", "es"] = "en"
    consent: bool = False
    systolic: int | None = Field(default=None, ge=0, le=400)
    diastolic: int | None = Field(default=None, ge=0, le=300)
    glucose: int | None = Field(default=None, ge=0, le=2000)


class CallOutcomeIn(BaseModel):
    outcome: Literal["no_answer", "booked", "declined"]


OK = {"ok": True}


# ---- dashboard + journeys
@router.get("/dashboard")
def dashboard(db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.get_dashboard(db)


@router.get("/journeys")
def journeys(status: str | None = None, type: str | None = None, search: str | None = None,
             db: Session = Depends(get_db), _: SessionContext = Staff) -> list[dict]:
    return svc.list_journeys(db, status, type, search)


@router.get("/journeys/{journey_id}")
def journey(journey_id: str, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    detail = svc.get_journey(db, journey_id)
    if detail is None:
        raise AppError("Journey not found", 404)
    return detail


@router.get("/appointments/eligible")
def eligible(db: Session = Depends(get_db), _: SessionContext = Staff) -> list[dict]:
    return svc.list_eligible_appointments(db)


@router.post("/appointments/{appointment_id}/start-journey")
def start_journey(appointment_id: str, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.start_discharge_journey(db, appointment_id)


@router.post("/journeys/{journey_id}/messages")
def staff_message(journey_id: str, body: BodyIn, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.send_staff_message(db, journey_id, body.body)


@router.post("/messages/{message_id}/approve")
def approve(message_id: str, body: BodyIn, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.approve_draft(db, message_id, body.body)


@router.post("/messages/{message_id}/reject")
def reject(message_id: str, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    svc.reject_draft(db, message_id)
    return OK


@router.post("/journeys/{journey_id}/pause")
def pause(journey_id: str, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    svc.pause_journey(db, journey_id)
    return OK


@router.post("/journeys/{journey_id}/resume")
def resume(journey_id: str, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    svc.resume_journey(db, journey_id)
    return OK


@router.post("/journeys/{journey_id}/stop")
def stop(journey_id: str, body: ReasonIn, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    svc.stop_journey(db, journey_id, body.reason)
    return OK


# ---- alerts (actor recorded from the authenticated user, not the request body)
@router.get("/alerts")
def alerts(db: Session = Depends(get_db), _: SessionContext = Staff) -> list[dict]:
    return svc.list_alerts(db)


@router.post("/alerts/{alert_id}/acknowledge")
def ack(alert_id: str, db: Session = Depends(get_db), ctx: SessionContext = Staff) -> dict:
    svc.acknowledge_alert(db, alert_id, actor_name(db, ctx))
    return OK


@router.post("/alerts/{alert_id}/assign")
def assign(alert_id: str, body: AssignIn, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    svc.assign_alert(db, alert_id, body.assignee)
    return OK


@router.post("/alerts/{alert_id}/notes")
def note(alert_id: str, body: BodyIn, db: Session = Depends(get_db), ctx: SessionContext = Staff) -> dict:
    svc.add_alert_note(db, alert_id, body.body, actor_name(db, ctx))
    return OK


@router.post("/alerts/{alert_id}/resolve")
def resolve(alert_id: str, db: Session = Depends(get_db), ctx: SessionContext = Staff) -> dict:
    svc.resolve_alert(db, alert_id, actor_name(db, ctx))
    return OK


# ---- camps
@router.get("/camps")
def camps(db: Session = Depends(get_db), _: SessionContext = Staff) -> list[dict]:
    return svc.list_camps(db)


@router.post("/camps")
def create_camp(body: CampIn, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.create_camp(db, body.name, body.code, body.location, body.heldOn)


@router.get("/camps/{camp_id}")
def camp(camp_id: str, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    detail = svc.get_camp(db, camp_id)
    if detail is None:
        raise AppError("Camp not found", 404)
    return detail


@router.post("/camps/{camp_id}/attendees")
def check_in(camp_id: str, body: CheckInIn, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.check_in_attendee(db, camp_id, body.model_dump())


@router.post("/camps/{camp_id}/start-outreach")
def start_outreach(camp_id: str, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.start_camp_outreach(db, camp_id)


@router.get("/camps/{camp_id}/funnel")
def funnel(camp_id: str, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.get_camp_funnel(db, camp_id)


@router.get("/camps/{camp_id}/call-list")
def call_list(camp_id: str, db: Session = Depends(get_db), _: SessionContext = Staff) -> list[dict]:
    return svc.get_camp_call_list(db, camp_id)


@router.post("/attendees/{attendee_id}/call-outcome")
def call_outcome(attendee_id: str, body: CallOutcomeIn, db: Session = Depends(get_db),
                 ctx: SessionContext = Staff) -> dict:
    svc.record_call_outcome(db, attendee_id, body.outcome, actor_name(db, ctx))
    return OK


# ---- simulated channel (demo: stands in for the inbound SMS/voice webhook)
@router.post("/simulator/journeys/{journey_id}/reply")
def sim_reply(journey_id: str, body: ReplyIn, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.receive_inbound_reply(db, journey_id, body.body, body.channel)


@router.post("/simulator/journeys/{journey_id}/keypad")
def sim_keypad(journey_id: str, body: KeypadIn, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.press_keypad(db, journey_id, body.digit)


@router.post("/simulator/journeys/{journey_id}/send-next")
def sim_send_next(journey_id: str, db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return svc.send_next_step_now(db, journey_id)


@router.post("/simulator/run-due")
def sim_run_due(db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    return {"sent": svc.run_due_steps(db)}


@router.post("/reset-demo")
def reset_demo(db: Session = Depends(get_db), _: SessionContext = Staff) -> dict:
    """Re-seed the Track B tables only (does not touch any other table)."""
    svc.reset_demo(db)
    return OK
