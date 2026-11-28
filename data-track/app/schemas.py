"""Pydantic request/response models - this file is the API contract for the AI + front-end."""
from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Channel = Literal["sms", "whatsapp", "voice", "web", "phone", "call", "email"]
Lang = Literal["en", "sw"]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ------------------------------------------------------------------ patients
class PatientOut(ORM):
    id: str
    mrn: str
    first_name: str
    last_name: str
    dob: date
    sex: str
    phone: str | None
    preferred_language: str
    city: str | None


class PatientMatch(BaseModel):
    patient: PatientOut
    score: float
    matched_on: list[str]
    same_name_count: int
    disambiguators: dict


class PatientSearchOut(BaseModel):
    confidence: Literal["exact", "probable", "ambiguous", "none"]
    matches: list[PatientMatch]
    hint: str | None = None


class PatientSummary(BaseModel):
    """Everything about one person in one place (feeds the AI / RAG and reception)."""
    patient: PatientOut
    conditions: list[str]
    medications: list[str]
    allergies: list[str]
    recent_visits: list[dict]
    active_lab_orders: list[dict]
    referrals: list[dict]
    pending_followups: list[dict]
    upcoming_bookings: list[dict]


# ------------------------------------------------------------------ labs
class StepOut(BaseModel):
    status: str
    label: str
    label_sw: str
    state: Literal["done", "current", "upcoming"]
    at: datetime | None
    by: str | None


class LabStatusOut(BaseModel):
    order_id: str
    order_no: str
    patient_id: str
    patient_name: str
    mrn: str
    test_code: str
    test_name: str
    ordered_name: str | None
    priority: str
    status: str
    status_label: str
    status_updated_at: datetime
    minutes_in_stage: int
    stuck: bool
    stuck_reason: str | None
    current_desk: str | None
    help_desk: str | None
    expected_ready_at: datetime | None
    result_flag: str | None
    timeline: list[StepOut]
    patient_message: str  # ready-to-send plain-language text (en)
    patient_message_sw: str


class LabLookupOut(BaseModel):
    confidence: str
    patient: PatientOut | None
    orders: list[LabStatusOut]
    message: str | None = None


class LabOrderCreate(BaseModel):
    patient_id: str | None = None
    mrn: str | None = None
    test: str = Field(description="Any name: 'CBC', 'full blood count', 'FBC', 'kipimo cha damu'...")
    priority: Literal["routine", "urgent"] = "routine"
    ordered_by: str | None = None
    visit_id: str | None = None
    notes: str | None = None


class LabStatusUpdate(BaseModel):
    status: Literal["sample_taken", "in_lab", "processing", "ready", "collected", "cancelled"]
    note: str | None = None
    result_flag: Literal["normal", "abnormal", "critical"] | None = None


class TestResolveOut(BaseModel):
    query: str
    code: str | None
    name: str | None
    confidence: float
    method: str
    explanation: str | None = None
    explanation_sw: str | None = None


# ------------------------------------------------------------------ camps / referrals
class CampCreate(BaseModel):
    name: str
    camp_type: str = Field(examples=["diabetes", "hypertension", "general"])
    location: str | None = None
    held_on: date


class CampOut(ORM):
    id: str
    name: str
    camp_type: str
    location: str | None
    held_on: date


class ReferralCreate(BaseModel):
    name: str
    phone: str | None = None
    dob: date | None = None
    language: Lang = "en"
    reason: str = Field(examples=["BP 168/104", "RBS 14.2 mmol/L"])
    risk: Literal["low", "medium", "high"] = "medium"
    patient_id: str | None = None


class ReferralUpdate(BaseModel):
    status: Literal["referred", "contacted", "booked", "attended", "no_show", "declined", "closed"] | None = None
    appointment_at: datetime | None = None
    outcome: str | None = None
    note: str | None = None


class ReferralOut(ORM):
    id: str
    camp_id: str
    patient_id: str | None
    name: str
    phone: str | None
    reason: str
    risk: str
    status: str
    referred_at: datetime
    contacted_at: datetime | None
    booked_at: datetime | None
    appointment_at: datetime | None
    attended_at: datetime | None
    outcome: str | None
    attempts: int
    last_updated_at: datetime


class CsvImportOut(BaseModel):
    created: int
    skipped: list[dict]
    matched_existing_patients: int


# ------------------------------------------------------------------ bookings
class BookingCreate(BaseModel):
    """What the AI posts after extracting a WhatsApp / SMS / voice-note request."""
    channel: Channel
    raw_text: str
    language: Lang = "en"
    patient_name: str | None = None
    phone: str | None = None
    dob: date | None = None
    mrn: str | None = None
    reason: str | None = None
    clinic: str | None = None
    preferred_date: date | None = None
    preferred_time: str | None = Field(default=None, description="morning | afternoon | evening | HH:MM")
    urgency: Literal["routine", "urgent"] = "routine"
    confidence: float | None = Field(default=None, ge=0, le=1)
    extraction: dict | None = None


class BookingOut(ORM):
    id: str
    channel: str
    language: str
    patient_id: str | None
    patient_name: str | None
    phone: str | None
    dob: date | None
    reason: str | None
    clinic: str | None
    preferred_date: date | None
    preferred_time: str | None
    urgency: str
    status: str
    slot_id: str | None
    confidence: float | None
    missing_fields: list | None
    created_at: datetime
    confirmed_at: datetime | None


class SlotOut(ORM):
    id: str
    clinic: str
    doctor: str | None
    starts_at: datetime
    duration_min: int


class BookingCreated(BaseModel):
    booking: BookingOut
    patient_match: PatientSearchOut | None
    missing_fields: list[str]
    suggested_slots: list[SlotOut]
    reply_hint: str  # what the AI should ask / confirm next, in the patient's language


class BookingConfirm(BaseModel):
    slot_id: str


# ------------------------------------------------------------------ engagement
class EngagementCreate(BaseModel):
    patient_id: str | None = None
    channel: Channel
    direction: Literal["outbound", "inbound"]
    kind: str = Field(examples=["lab_update", "camp_followup", "post_visit_checkin", "feedback"])
    message: str | None = None
    status: Literal["queued", "sent", "delivered", "failed", "replied"] = "sent"
    related_type: str | None = None
    related_id: str | None = None
    payload: dict | None = None
    provider_ref: str | None = None


class EngagementOut(ORM):
    id: str
    patient_id: str | None
    channel: str
    direction: str
    kind: str
    message: str | None
    status: str
    related_type: str | None
    related_id: str | None
    payload: dict | None
    created_at: datetime


class FollowupOut(ORM):
    id: str
    task_type: str
    patient_id: str | None
    referral_id: str | None
    visit_id: str | None
    lab_order_id: str | None
    channel: str
    due_at: datetime
    status: str
    attempt_no: int
    message_template: str | None


class FollowupComplete(BaseModel):
    outcome: Literal["reached", "no_answer", "booked", "declined", "wrong_number"] = "reached"
    note: str | None = None


class DischargeIn(BaseModel):
    next_appointment_at: datetime | None = None
    discharged_at: datetime | None = None


class FeedbackIn(BaseModel):
    patient_id: str
    visit_id: str | None = None
    feeling: Literal["better", "same", "worse"] | None = None
    rating: int | None = Field(default=None, ge=1, le=5)
    comment: str | None = None
    channel: Channel = "sms"
    returned_to_hospital: bool | None = None


class FollowupCreate(BaseModel):
    """Staff/AI-raised task, e.g. an emergency flag or a clinical callback."""
    task_type: Literal["clinical_callback", "staff_review", "emergency_flag", "camp_call", "appointment_reminder"]
    patient_id: str | None = None
    channel: Literal["sms", "whatsapp", "call"] = "call"
    due_in_minutes: int = Field(default=0, ge=0, le=60 * 24 * 14)
    note: str | None = None
