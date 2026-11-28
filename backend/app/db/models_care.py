"""Gura Care Connect: patient <-> treating doctor chat, wellness checks, red-flag alerts.

Fictional demo data only. No diagnosis is produced anywhere in this module.
Contract: docs/hackathon/care-contract.md
"""
from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import JSON, Boolean, Date, DateTime, ForeignKey, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.models import utcnow


class CareAssignment(Base):
    """Which existing Gura doctor (Provider) treated this patient. One per patient."""

    __tablename__ = "care_assignments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("organizations.id"), index=True)
    patient_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("patients.id"), unique=True, index=True)
    provider_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("providers.id"), index=True)
    visit_reason: Mapped[str] = mapped_column(String(200), default="")  # non-diagnostic, e.g. "BP review"
    visit_date: Mapped[date | None] = mapped_column(Date)
    ward: Mapped[str] = mapped_column(String(80), default="")
    source: Mapped[str] = mapped_column(String(40), default="data-track")
    is_synthetic: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CareMessage(Base):
    """One chat bubble. sender: patient | doctor | system. status: sent | draft | rejected.
    kind: chat | wellness | ai_draft. Drafts are never visible to the patient."""

    __tablename__ = "care_messages"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("organizations.id"), index=True)
    patient_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("patients.id"), index=True)
    provider_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("providers.id"), index=True)
    sender: Mapped[str] = mapped_column(String(10))
    kind: Mapped[str] = mapped_column(String(12), default="chat")
    status: Mapped[str] = mapped_column(String(10), default="sent", index=True)
    body: Mapped[str] = mapped_column(Text)
    created_by: Mapped[str] = mapped_column(String(200), default="")
    approved_by: Mapped[str | None] = mapped_column(String(200))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    read_by_doctor: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class WellnessCheck(Base):
    __tablename__ = "wellness_checks"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("organizations.id"), index=True)
    patient_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("patients.id"), index=True)
    provider_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("providers.id"), index=True)
    answers: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    red_flags: Mapped[list[Any]] = mapped_column(JSON, default=list)  # [{code, label, severity}]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CareAlert(Base):
    """Doctor-only alert raised by wellness-check red flags. status: open | acknowledged | resolved."""

    __tablename__ = "care_alerts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("organizations.id"), index=True)
    patient_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("patients.id"), index=True)
    provider_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("providers.id"), index=True)
    wellness_check_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("wellness_checks.id"))
    severity: Mapped[str] = mapped_column(String(10))  # high | medium
    reasons: Mapped[list[Any]] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(14), default="open", index=True)
    acknowledged_by: Mapped[str | None] = mapped_column(String(200))
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
