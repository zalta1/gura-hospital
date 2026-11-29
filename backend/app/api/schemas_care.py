"""Pydantic models for Gura Care Connect (docs/hackathon/care-contract.md)."""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field


# ---- demo pickers / sessions
class DemoPatient(BaseModel):
    patient_id: UUID
    name: str
    mrn: str | None
    doctor_name: str
    doctor_specialty: str
    visit_reason: str
    ward: str


class DemoDoctor(BaseModel):
    provider_id: UUID
    name: str
    specialty: str
    patient_count: int
    open_alerts: int


class PatientSessionRequest(BaseModel):
    patient_id: UUID


class DoctorSessionRequest(BaseModel):
    provider_id: UUID


class PatientSessionResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    role: Literal["patient"] = "patient"
    patient_id: UUID


class DoctorSessionResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    role: Literal["physician"] = "physician"
    provider_id: UUID
    name: str


# ---- shared shapes
class Message(BaseModel):
    id: UUID
    patient_id: UUID
    provider_id: UUID
    sender: str
    kind: str
    status: str
    body: str
    created_at: datetime
    approved_by: str | None = None


class DoctorMessage(Message):
    """Doctor-facing only: emergency categories detected in a patient chat message (computed on read)."""
    safety_flags: list[str] = Field(default_factory=list)


class RedFlag(BaseModel):
    code: str
    label: str
    severity: str


class Alert(BaseModel):
    id: UUID
    patient_id: UUID
    patient_name: str
    severity: str
    reasons: list[RedFlag]
    status: str
    created_at: datetime
    wellness_check_id: UUID


class PatientRef(BaseModel):
    id: UUID
    name: str
    mrn: str | None


class DoctorRef(BaseModel):
    provider_id: UUID
    name: str
    specialty: str


class CareMe(BaseModel):
    patient: PatientRef
    doctor: DoctorRef
    visit_reason: str
    ward: str


class MessageCreate(BaseModel):
    body: str = Field(min_length=1, max_length=2000)


class ApproveRequest(BaseModel):
    body: str | None = Field(default=None, max_length=2000)


class WellnessQuestion(BaseModel):
    id: str
    text: str
    text_sw: str
    type: Literal["choice", "scale", "yesno", "text"]
    options: list[Any] | None = None


class WellnessSubmit(BaseModel):
    answers: dict[str, Any]


class WellnessSubmitResponse(BaseModel):
    check_id: UUID
    message: str


# ---- doctor views
class DoctorPatientRow(BaseModel):
    patient_id: UUID
    name: str
    mrn: str | None
    visit_reason: str
    ward: str
    last_message: str | None
    last_message_at: datetime | None
    unread: int
    open_alerts: int
    max_severity: str | None
    chat_safety_flag: bool = False


class AssignmentOut(BaseModel):
    provider_id: UUID
    doctor_name: str
    visit_reason: str
    visit_date: date | None
    ward: str


class WellnessCheckOut(BaseModel):
    id: UUID
    answers: dict[str, Any]
    red_flags: list[RedFlag]
    created_at: datetime


class DoctorPatientDetail(BaseModel):
    patient: PatientRef
    assignment: AssignmentOut
    messages: list[DoctorMessage]
    wellness_checks: list[WellnessCheckOut]
    alerts: list[Alert]


class NamesakePatient(BaseModel):
    patient_id: UUID
    name: str
    mrn: str | None
    ward: str | None
    doctor_name: str | None


class CareBrief(BaseModel):
    mode: Literal["rules", "live"]
    brief: str
    namesakes: int
    namesake_patients: list[NamesakePatient]
    generated_at: datetime


class ProviderLookup(BaseModel):
    provider_id: UUID
    name: str
    slug: str
