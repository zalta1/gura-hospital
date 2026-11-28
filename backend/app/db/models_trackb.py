"""Gura Care Track B: outreach journeys, simulated messages, alerts, health camps.

Fictional demo data only. Nothing here sends a real SMS/call/email and no diagnosis is produced.
IDs are strings (e.g. "tb-jrn-01") and timestamps are ISO-8601 UTC strings so the API can return
exactly the shapes in src/lib/trackb/types.ts. Tables are demo-scoped (no organization_id) and are
only reachable through staff/physician/admin routes in app/api/routes/trackb.py.
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import JSON, Boolean, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

_TS = 40


class TrackbPatient(Base):
    __tablename__ = "trackb_patients"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    ref: Mapped[str] = mapped_column(String(40))
    display_name: Mapped[str] = mapped_column(String(200))
    phone: Mapped[str] = mapped_column(String(40))
    language: Mapped[str] = mapped_column(String(4), default="en")
    consent: Mapped[str] = mapped_column(String(12), default="missing")
    consent_at: Mapped[str | None] = mapped_column(String(_TS))


class TrackbAppointment(Base):
    __tablename__ = "trackb_appointments"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    patient_id: Mapped[str] = mapped_column(String(64), index=True)
    reason: Mapped[str] = mapped_column(String(200), default="")
    discharged_at: Mapped[str] = mapped_column(String(_TS))


class TrackbJourney(Base):
    __tablename__ = "trackb_journeys"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    patient_id: Mapped[str] = mapped_column(String(64), index=True)
    appointment_id: Mapped[str | None] = mapped_column(String(64))
    camp_id: Mapped[str | None] = mapped_column(String(64))
    type: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16), index=True)
    ended_reason: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[str] = mapped_column(String(_TS))
    last_contact_at: Mapped[str | None] = mapped_column(String(_TS))


class TrackbStep(Base):
    __tablename__ = "trackb_steps"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    journey_id: Mapped[str] = mapped_column(String(64), index=True)
    due_at: Mapped[str] = mapped_column(String(_TS))
    template: Mapped[str] = mapped_column(String(40))
    channel: Mapped[str] = mapped_column(String(8))
    requires_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(10))
    sent_at: Mapped[str | None] = mapped_column(String(_TS))
    note: Mapped[str | None] = mapped_column(String(300))


class TrackbMessage(Base):
    __tablename__ = "trackb_messages"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    patient_id: Mapped[str] = mapped_column(String(64), index=True)
    journey_id: Mapped[str | None] = mapped_column(String(64), index=True)
    direction: Mapped[str] = mapped_column(String(4))
    channel: Mapped[str] = mapped_column(String(8))
    body: Mapped[str] = mapped_column(Text, default="")
    intent: Mapped[str | None] = mapped_column(String(16))
    sentiment: Mapped[str | None] = mapped_column(String(16))
    red_flag: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(10))
    author: Mapped[str] = mapped_column(String(10))
    draft_reason: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[str] = mapped_column(String(_TS))


class TrackbAlert(Base):
    __tablename__ = "trackb_alerts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    patient_id: Mapped[str] = mapped_column(String(64), index=True)
    journey_id: Mapped[str | None] = mapped_column(String(64))
    source_message_id: Mapped[str | None] = mapped_column(String(64))
    reason: Mapped[str] = mapped_column(Text)
    severity: Mapped[str] = mapped_column(String(10))
    status: Mapped[str] = mapped_column(String(14), index=True)
    assigned_to: Mapped[str | None] = mapped_column(String(200))
    notes: Mapped[list[Any]] = mapped_column(JSON, default=list)
    created_at: Mapped[str] = mapped_column(String(_TS))
    acknowledged_at: Mapped[str | None] = mapped_column(String(_TS))
    resolved_at: Mapped[str | None] = mapped_column(String(_TS))


class TrackbCamp(Base):
    __tablename__ = "trackb_camps"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    location: Mapped[str] = mapped_column(String(200))
    held_on: Mapped[str] = mapped_column(String(_TS))
    created_at: Mapped[str] = mapped_column(String(_TS))


class TrackbAttendee(Base):
    __tablename__ = "trackb_attendees"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    camp_id: Mapped[str] = mapped_column(String(64), index=True)
    patient_id: Mapped[str] = mapped_column(String(64))
    systolic: Mapped[int | None] = mapped_column(Integer)
    diastolic: Mapped[int | None] = mapped_column(Integer)
    glucose: Mapped[int | None] = mapped_column(Integer)
    risk_flags: Mapped[list[Any]] = mapped_column(JSON, default=list)
    outreach_status: Mapped[str] = mapped_column(String(14))
    journey_id: Mapped[str | None] = mapped_column(String(64))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[str] = mapped_column(String(_TS))


TRACKB_MODELS = (
    TrackbPatient,
    TrackbAppointment,
    TrackbJourney,
    TrackbStep,
    TrackbMessage,
    TrackbAlert,
    TrackbCamp,
    TrackbAttendee,
)
