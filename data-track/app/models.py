"""Relational schema (SQLAlchemy 2.0). Runs unchanged on SQLite and PostgreSQL.

Tables
------
patients, test_catalog, test_aliases, visits,
lab_orders, lab_status_history,
camps, referral_events, followup_tasks,
clinic_slots, booking_requests,
engagement_logs, audit_log
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    TypeDecorator,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> str:
    return uuid.uuid4().hex


class TZDateTime(TypeDecorator):
    """Always store UTC, always return tz-aware. SQLite drops tzinfo, so re-attach it on read."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    def process_result_value(self, value, dialect):
        if value is None:
            return None
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


class Base(DeclarativeBase):
    pass


# --------------------------------------------------------------------------- patients
class Patient(Base):
    __tablename__ = "patients"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    mrn: Mapped[str] = mapped_column(String(20), unique=True, index=True)  # hospital ID
    synthea_id: Mapped[str | None] = mapped_column(String(64), unique=True)
    first_name: Mapped[str] = mapped_column(String(80))
    last_name: Mapped[str] = mapped_column(String(80))
    full_name_norm: Mapped[str] = mapped_column(String(180), index=True)  # lower, no accents
    dob: Mapped[date] = mapped_column(Date, index=True)
    sex: Mapped[str] = mapped_column(String(10))
    phone: Mapped[str | None] = mapped_column(String(20), index=True)  # E.164
    email: Mapped[str | None] = mapped_column(String(120))
    preferred_language: Mapped[str] = mapped_column(String(5), default="en")  # en | sw
    city: Mapped[str | None] = mapped_column(String(80))
    county: Mapped[str | None] = mapped_column(String(80))
    consent_messaging: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)

    # Compact clinical summary built from the Synthea history (used by Track 1 / RAG).
    conditions: Mapped[list | None] = mapped_column(JSON)
    medications: Mapped[list | None] = mapped_column(JSON)
    allergies: Mapped[list | None] = mapped_column(JSON)

    __table_args__ = (Index("ix_patients_name_dob", "full_name_norm", "dob"),)


class Visit(Base):
    """An encounter / discharge / camp visit. Drives the post-visit retention loop."""

    __tablename__ = "visits"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    patient_id: Mapped[str] = mapped_column(ForeignKey("patients.id"), index=True)
    visit_type: Mapped[str] = mapped_column(String(30))  # outpatient|inpatient|emergency|camp
    reason: Mapped[str | None] = mapped_column(String(200))
    clinic: Mapped[str | None] = mapped_column(String(80))
    doctor: Mapped[str | None] = mapped_column(String(80))
    started_at: Mapped[datetime] = mapped_column(TZDateTime())
    discharged_at: Mapped[datetime | None] = mapped_column(TZDateTime(), index=True)
    next_appointment_at: Mapped[datetime | None] = mapped_column(TZDateTime())
    synthea_encounter_id: Mapped[str | None] = mapped_column(String(64))


# --------------------------------------------------------------------------- lab tracking
class TestCatalog(Base):
    __test__ = False
    """Canonical test list. 'Same service, different names' is solved via TestAlias."""

    __tablename__ = "test_catalog"

    code: Mapped[str] = mapped_column(String(20), primary_key=True)  # e.g. CBC
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(40))
    loinc: Mapped[str | None] = mapped_column(String(20))
    desk: Mapped[str] = mapped_column(String(60))  # who can help the patient
    expected_minutes: Mapped[int] = mapped_column(Integer)  # end-to-end turnaround
    patient_explanation: Mapped[str | None] = mapped_column(Text)  # plain-language, en
    patient_explanation_sw: Mapped[str | None] = mapped_column(Text)


class TestAlias(Base):
    __test__ = False
    __tablename__ = "test_aliases"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    alias_norm: Mapped[str] = mapped_column(String(120), index=True)
    test_code: Mapped[str] = mapped_column(ForeignKey("test_catalog.code"))
    lang: Mapped[str] = mapped_column(String(5), default="en")

    __table_args__ = (UniqueConstraint("alias_norm", "test_code"),)


class LabOrder(Base):
    __tablename__ = "lab_orders"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    order_no: Mapped[str] = mapped_column(String(20), unique=True, index=True)  # LAB-000123
    patient_id: Mapped[str] = mapped_column(ForeignKey("patients.id"), index=True)
    visit_id: Mapped[str | None] = mapped_column(ForeignKey("visits.id"))
    test_code: Mapped[str] = mapped_column(ForeignKey("test_catalog.code"))
    ordered_name: Mapped[str | None] = mapped_column(String(120))  # as the doctor typed it
    ordered_by: Mapped[str | None] = mapped_column(String(80))
    priority: Mapped[str] = mapped_column(String(10), default="routine")  # routine|urgent
    status: Mapped[str] = mapped_column(String(20), index=True)
    status_updated_at: Mapped[datetime] = mapped_column(TZDateTime(), index=True)
    ordered_at: Mapped[datetime] = mapped_column(TZDateTime())
    expected_ready_at: Mapped[datetime | None] = mapped_column(TZDateTime())
    current_desk: Mapped[str | None] = mapped_column(String(60))
    result_flag: Mapped[str | None] = mapped_column(String(20))  # normal|abnormal|critical
    notes: Mapped[str | None] = mapped_column(Text)

    patient: Mapped[Patient] = relationship()
    test: Mapped[TestCatalog] = relationship()
    history: Mapped[list["LabStatusHistory"]] = relationship(
        back_populates="order", order_by="LabStatusHistory.changed_at", cascade="all, delete-orphan"
    )


class LabStatusHistory(Base):
    __tablename__ = "lab_status_history"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    order_id: Mapped[str] = mapped_column(ForeignKey("lab_orders.id"), index=True)
    from_status: Mapped[str | None] = mapped_column(String(20))
    to_status: Mapped[str] = mapped_column(String(20))
    changed_at: Mapped[datetime] = mapped_column(TZDateTime())
    changed_by: Mapped[str] = mapped_column(String(80))
    desk: Mapped[str | None] = mapped_column(String(60))
    note: Mapped[str | None] = mapped_column(Text)

    order: Mapped[LabOrder] = relationship(back_populates="history")


# --------------------------------------------------------------------------- camps
class Camp(Base):
    __tablename__ = "camps"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120))
    camp_type: Mapped[str] = mapped_column(String(40))  # diabetes|hypertension|general|...
    location: Mapped[str | None] = mapped_column(String(120))
    held_on: Mapped[date] = mapped_column(Date)


class ReferralEvent(Base):
    """One person referred at a camp. Funnel: referred→contacted→booked→attended→outcome."""

    __tablename__ = "referral_events"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    camp_id: Mapped[str] = mapped_column(ForeignKey("camps.id"), index=True)
    patient_id: Mapped[str | None] = mapped_column(ForeignKey("patients.id"), index=True)
    # Camp attendees are often not registered yet, so keep raw capture details too.
    name: Mapped[str] = mapped_column(String(160))
    phone: Mapped[str | None] = mapped_column(String(20))
    dob: Mapped[date | None] = mapped_column(Date)
    language: Mapped[str] = mapped_column(String(5), default="en")
    reason: Mapped[str] = mapped_column(String(160))  # e.g. "BP 168/104", "RBS 14.2 mmol/L"
    risk: Mapped[str] = mapped_column(String(10), default="medium")  # low|medium|high
    status: Mapped[str] = mapped_column(String(20), default="referred", index=True)
    referred_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    contacted_at: Mapped[datetime | None] = mapped_column(TZDateTime())
    booked_at: Mapped[datetime | None] = mapped_column(TZDateTime())
    appointment_at: Mapped[datetime | None] = mapped_column(TZDateTime())
    attended_at: Mapped[datetime | None] = mapped_column(TZDateTime())
    outcome: Mapped[str | None] = mapped_column(String(160))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    last_updated_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)

    camp: Mapped[Camp] = relationship()
    patient: Mapped[Patient | None] = relationship()


class FollowupTask(Base):
    """Generic outreach queue: camp follow-ups, post-visit check-ins, lab-ready pings."""

    __tablename__ = "followup_tasks"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    task_type: Mapped[str] = mapped_column(String(30), index=True)
    # camp_call | camp_reminder | post_visit_checkin | appointment_reminder | lab_ready
    patient_id: Mapped[str | None] = mapped_column(ForeignKey("patients.id"), index=True)
    referral_id: Mapped[str | None] = mapped_column(ForeignKey("referral_events.id"))
    visit_id: Mapped[str | None] = mapped_column(ForeignKey("visits.id"))
    lab_order_id: Mapped[str | None] = mapped_column(ForeignKey("lab_orders.id"))
    channel: Mapped[str] = mapped_column(String(10), default="sms")  # sms|whatsapp|call
    due_at: Mapped[datetime] = mapped_column(TZDateTime(), index=True)
    status: Mapped[str] = mapped_column(String(15), default="pending", index=True)
    # pending | done | skipped | failed
    attempt_no: Mapped[int] = mapped_column(Integer, default=1)
    message_template: Mapped[str | None] = mapped_column(String(60))
    completed_at: Mapped[datetime | None] = mapped_column(TZDateTime())
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)

    patient: Mapped[Patient | None] = relationship()


# --------------------------------------------------------------------------- bookings
class ClinicSlot(Base):
    __tablename__ = "clinic_slots"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    clinic: Mapped[str] = mapped_column(String(80), index=True)
    doctor: Mapped[str | None] = mapped_column(String(80))
    starts_at: Mapped[datetime] = mapped_column(TZDateTime(), index=True)
    duration_min: Mapped[int] = mapped_column(Integer, default=20)
    booked_by_request_id: Mapped[str | None] = mapped_column(String(32))

    __table_args__ = (UniqueConstraint("clinic", "doctor", "starts_at"),)


class BookingRequest(Base):
    __tablename__ = "booking_requests"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    channel: Mapped[str] = mapped_column(String(15))  # sms|whatsapp|voice|web|phone
    raw_text: Mapped[str] = mapped_column(Text)
    language: Mapped[str] = mapped_column(String(5), default="en")
    patient_id: Mapped[str | None] = mapped_column(ForeignKey("patients.id"), index=True)
    patient_name: Mapped[str | None] = mapped_column(String(160))
    phone: Mapped[str | None] = mapped_column(String(20))
    dob: Mapped[date | None] = mapped_column(Date)
    reason: Mapped[str | None] = mapped_column(String(200))
    clinic: Mapped[str | None] = mapped_column(String(80))
    preferred_date: Mapped[date | None] = mapped_column(Date)
    preferred_time: Mapped[str | None] = mapped_column(String(20))  # morning|afternoon|HH:MM
    urgency: Mapped[str] = mapped_column(String(10), default="routine")
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    # pending | needs_info | confirmed | rejected | cancelled
    slot_id: Mapped[str | None] = mapped_column(ForeignKey("clinic_slots.id"))
    extraction: Mapped[dict | None] = mapped_column(JSON)  # raw AI output, for audit
    confidence: Mapped[float | None] = mapped_column(Float)
    missing_fields: Mapped[list | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    confirmed_at: Mapped[datetime | None] = mapped_column(TZDateTime())


# --------------------------------------------------------------------------- engagement + audit
class EngagementLog(Base):
    __tablename__ = "engagement_logs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    patient_id: Mapped[str | None] = mapped_column(ForeignKey("patients.id"), index=True)
    channel: Mapped[str] = mapped_column(String(10))  # sms|whatsapp|call|email|web
    direction: Mapped[str] = mapped_column(String(10))  # outbound|inbound
    kind: Mapped[str] = mapped_column(String(30), index=True)
    # lab_update | camp_followup | post_visit_checkin | feedback | booking_confirmation | reminder
    message: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(15), default="sent")  # queued|sent|delivered|failed|replied
    related_type: Mapped[str | None] = mapped_column(String(30))
    related_id: Mapped[str | None] = mapped_column(String(32))
    payload: Mapped[dict | None] = mapped_column(JSON)  # e.g. {"feeling": "better", "rating": 5}
    provider_ref: Mapped[str | None] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow, index=True)


class AuditLog(Base):
    """Append-only: who did what, when. Never updated or deleted by the app."""

    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow, index=True)
    actor: Mapped[str] = mapped_column(String(80))  # e.g. staff:reception-1, ai:claude, system
    actor_role: Mapped[str | None] = mapped_column(String(20))
    action: Mapped[str] = mapped_column(String(60), index=True)
    entity_type: Mapped[str] = mapped_column(String(30), index=True)
    entity_id: Mapped[str | None] = mapped_column(String(32), index=True)
    detail: Mapped[dict | None] = mapped_column(JSON)
