"""Request/response models for the Person 1 APIs (labs, bookings, referrals, engagements, patient auth)."""

from __future__ import annotations

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.db.models import BookingSource, EngagementChannel, EngagementDirection, LabStatus
from app.services.actor import nairobi_today
from app.services.phone import validated_phone


def _non_empty(v: str) -> str:
    v = (v or "").strip()
    if not v:
        raise ValueError("Must not be empty.")
    return v


# ---- auth ----
class PatientTokenRequest(BaseModel):
    phone: str = Field(min_length=6, max_length=40)
    hospital_id: str = Field(min_length=1, max_length=32)


class PatientTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str = "patient"
    patient_id: UUID
    organization_id: UUID


# ---- labs ----
class LabTransitionRequest(BaseModel):
    to_status: LabStatus
    reason: str | None = Field(default=None, max_length=2000)


# ---- bookings ----
class BookingCreate(BaseModel):
    patient_name: str = Field(max_length=200)
    phone: str = Field(max_length=40)
    hospital_id: str | None = Field(default=None, max_length=32)
    department: str = Field(max_length=120)
    preferred_date: date | None = None
    preferred_time_window: Literal["morning", "afternoon", "evening"] | None = None
    reason: str | None = Field(default=None, max_length=2000)
    source: BookingSource = BookingSource.web
    idempotency_key: str | None = Field(default=None, min_length=1, max_length=80)

    check_required = field_validator("patient_name", "department")(_non_empty)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        return validated_phone(v)

    @field_validator("preferred_date")
    @classmethod
    def _not_past(cls, v: date | None) -> date | None:
        if v is not None and v < nairobi_today():
            raise ValueError("preferred_date cannot be in the past.")
        return v


# ---- referrals ----
class ReferralCreate(BaseModel):
    patient_name: str = Field(max_length=200)
    phone: str = Field(max_length=40)
    camp_name: str = Field(max_length=200)
    camp_date: date
    referred_to_department: str = Field(max_length=120)
    reason: str = Field(max_length=2000)
    hospital_id: str | None = Field(default=None, max_length=32)

    check_required = field_validator("patient_name", "camp_name", "referred_to_department", "reason")(_non_empty)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        return validated_phone(v)

    @field_validator("camp_date")
    @classmethod
    def _not_future(cls, v: date) -> date:
        if v > nairobi_today():
            raise ValueError("camp_date cannot be in the future.")
        return v


# ---- engagements ----
class EngagementCreate(BaseModel):
    patient_id: UUID | None = None
    related_type: Literal["lab", "booking", "referral"]
    related_id: UUID | None = None
    channel: EngagementChannel
    direction: EngagementDirection = EngagementDirection.outbound
    message: str = Field(max_length=1000)

    check_required = field_validator("message")(_non_empty)


class EngagementDecision(BaseModel):
    approve: bool


# ---- ai ----
class ParseBookingRequest(BaseModel):
    text: str = Field(max_length=2000)

    check_required = field_validator("text")(_non_empty)


class ExplainStatusRequest(BaseModel):
    lab_id: UUID
