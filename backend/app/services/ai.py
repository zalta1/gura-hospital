"""AI wrappers: booking-text parsing and plain-language lab status explanations.

Claude is used only when `ANTHROPIC_API_KEY` is set and the call succeeds within 8s;
otherwise (missing key, network error, bad JSON, failed validation, unsafe wording)
a deterministic keyword/regex fallback is returned. Outputs are drafts / logistics only:
no booking is ever created here and no clinical interpretation is ever produced.
The API key is never logged or returned.
"""

from __future__ import annotations

import json
import logging
import os
import re
from datetime import date, timedelta
from typing import Literal

import httpx
from pydantic import BaseModel, Field, ValidationError, field_validator

from app.db.models import LabOrder, LabStatus
from app.services import lab_status
from app.services.actor import nairobi_today
from app.services.phone import is_valid_phone, normalize_phone

logger = logging.getLogger(__name__)

ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
ANTHROPIC_VERSION = "2023-06-01"
DEFAULT_MODEL = "claude-sonnet-4-5"
TIMEOUT_SECONDS = 8.0

SAFETY_LINE = "If you feel unwell, contact the hospital or go to emergency."

Department = Literal[
    "ophthalmology", "paediatrics", "maternity", "dental", "diabetes clinic", "general OPD"
]
TimeWindow = Literal["morning", "afternoon", "evening"]


# ---------------------------------------------------------------- models
class BookingDraft(BaseModel):
    department: Department
    preferred_date: date | None = None
    preferred_time_window: TimeWindow | None = None
    phone: str | None = None
    confidence: float = Field(ge=0.0, le=1.0)
    needs_staff_review: Literal[True] = True
    source: Literal["fallback", "claude"] = "fallback"

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str | None) -> str | None:
        if v is None:
            return None
        p = normalize_phone(v)
        return p if is_valid_phone(p) else None

    @field_validator("preferred_date")
    @classmethod
    def _not_past(cls, v: date | None) -> date | None:
        return None if v is not None and v < nairobi_today() else v


class StatusExplanation(BaseModel):
    explanation: str = Field(min_length=1, max_length=800)


# ---------------------------------------------------------------- Claude transport
def _claude_json(system: str, user: str, max_tokens: int = 400) -> dict | None:
    """Return parsed JSON from Claude, or None on missing key / any error."""
    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not key:
        return None
    try:
        resp = httpx.post(
            ANTHROPIC_URL,
            headers={
                "x-api-key": key,
                "anthropic-version": ANTHROPIC_VERSION,
                "content-type": "application/json",
            },
            json={
                "model": os.environ.get("ANTHROPIC_MODEL", "").strip() or DEFAULT_MODEL,
                "max_tokens": max_tokens,
                "system": system,
                "messages": [{"role": "user", "content": user}],
            },
            timeout=TIMEOUT_SECONDS,
        )
        resp.raise_for_status()
        text = "".join(
            b.get("text", "") for b in resp.json().get("content", []) if b.get("type") == "text"
        )
        start, end = text.find("{"), text.rfind("}")
        if start == -1 or end <= start:
            raise ValueError("no JSON object in response")
        data = json.loads(text[start : end + 1])
        if not isinstance(data, dict):
            raise ValueError("JSON is not an object")
        return data
    except Exception as exc:  # noqa: BLE001 - any failure means fallback
        # Only the exception type: messages/requests could carry headers.
        logger.warning("Claude call failed (%s); using fallback.", type(exc).__name__)
        return None


# ---------------------------------------------------------------- parse-booking fallback
# Order matters: more specific clinics first.
_DEPARTMENT_KEYWORDS: list[tuple[Department, tuple[str, ...]]] = [
    ("maternity", (r"pregnan\w*", r"antenatal", r"anc", r"maternity", r"mjamzito", r"ujauzito")),
    ("dental", (r"teeth", r"tooth\w*", r"dent\w*", r"meno", r"jino")),
    ("ophthalmology", (r"eyes?", r"vision", r"ophthalm\w*", r"macho", r"jicho")),
    ("diabetes clinic", (r"sugar", r"diabet\w*", r"kisukari")),
    ("paediatrics", (r"child\w*", r"bab(?:y|ies)", r"kids?", r"infant", r"p(?:a)?ediatric\w*", r"mtoto", r"watoto")),
]

_WEEKDAYS = {
    "monday": 0, "jumatatu": 0,
    "tuesday": 1, "jumanne": 1,
    "wednesday": 2, "jumatano": 2,
    "thursday": 3, "alhamisi": 3,
    "friday": 4, "ijumaa": 4,
    "saturday": 5, "jumamosi": 5,
    "sunday": 6, "jumapili": 6,
}

_TIME_WINDOWS: list[tuple[TimeWindow, tuple[str, ...]]] = [
    ("morning", ("morning", "asubuhi")),
    ("afternoon", ("afternoon", "mchana")),
    ("evening", ("evening", "jioni")),
]

# Kenyan mobile: +254 / 254 / 0 then 7xx or 1xx and 8 more digits, spaces/dashes allowed.
_PHONE_RE = re.compile(r"(?:\+?254|\b0)[\s-]*[17](?:[\s-]*\d){8}\b")


def _has_word(text: str, patterns: tuple[str, ...]) -> bool:
    return any(re.search(rf"\b{p}\b", text) for p in patterns)


def _extract_department(text: str) -> tuple[Department, bool]:
    for dept, patterns in _DEPARTMENT_KEYWORDS:
        if _has_word(text, patterns):
            return dept, True
    return "general OPD", False


def _extract_date(text: str, today: date) -> date | None:
    if re.search(r"\b(day after tomorrow|keshokutwa)\b", text):
        return today + timedelta(days=2)
    if re.search(r"\b(tomorrow|kesho)\b", text):
        return today + timedelta(days=1)
    if re.search(r"\b(today|leo)\b", text):
        return today
    for name, wd in _WEEKDAYS.items():
        if re.search(rf"\b{name}\b", text):
            ahead = (wd - today.weekday()) % 7 or 7  # next occurrence, never today
            return today + timedelta(days=ahead)
    return None


def _extract_time_window(text: str) -> TimeWindow | None:
    for window, words in _TIME_WINDOWS:
        if _has_word(text, words):
            return window
    return None


def _extract_phone(text: str) -> str | None:
    for m in _PHONE_RE.finditer(text):
        p = normalize_phone(m.group(0))
        if is_valid_phone(p):
            return p
    return None


def parse_booking_fallback(text: str, today: date | None = None) -> BookingDraft:
    today = today or nairobi_today()
    lower = (text or "").lower()
    department, dept_found = _extract_department(lower)
    preferred_date = _extract_date(lower, today)
    window = _extract_time_window(lower)
    phone = _extract_phone(text or "")
    found = sum([dept_found, preferred_date is not None, window is not None, phone is not None])
    return BookingDraft(
        department=department,
        preferred_date=preferred_date,
        preferred_time_window=window,
        phone=phone,
        confidence=round(min(0.9, 0.2 + 0.175 * found), 2),
        source="fallback",
    )


_PARSE_SYSTEM = (
    "You extract appointment-booking logistics from a patient message for a Kenyan hospital. "
    "Messages may mix English and Swahili. Do NOT give medical advice or diagnoses. "
    "Reply with ONLY a JSON object, no prose, with keys: "
    '"department" (one of "ophthalmology","paediatrics","maternity","dental","diabetes clinic","general OPD"), '
    '"preferred_date" ("YYYY-MM-DD" or null; resolve relative days like "kesho"/"next Tuesday" from today\'s date), '
    '"preferred_time_window" ("morning","afternoon","evening" or null), '
    '"phone" (as written, or null), "confidence" (0.0-1.0).'
)


def parse_booking(text: str) -> BookingDraft:
    today = nairobi_today()
    data = _claude_json(
        _PARSE_SYSTEM,
        f"Today's date in Africa/Nairobi is {today.isoformat()} ({today.strftime('%A')}).\n"
        f"Message:\n<<<\n{text}\n>>>",
    )
    if data is not None:
        try:
            data = {**data, "needs_staff_review": True, "source": "claude"}
            return BookingDraft.model_validate(data)
        except ValidationError:
            logger.warning("Claude booking draft failed validation; using fallback.")
    return parse_booking_fallback(text, today)


# ---------------------------------------------------------------- explain-status
# Anything that reads like clinical interpretation, results or treatment advice.
_DIAGNOSIS_RE = re.compile(
    r"\b("
    r"diagnos\w*|positive|negative|normal|abnormal\w*|infect\w*|disease\w*|cancer\w*|tumou?r\w*|"
    r"malaria|diabet\w*|an(?:a)?emi\w*|hiv|aids|tuberculosis|tb|typhoid|cholesterol|"
    r"elevated|deficien\w*|levels?|count|treat\w*|prescri\w*|medicat\w*|medicine\w*|dose\w*|"
    r"symptom\w*|condition\w*|you have|results? (?:show|indicate|suggest)\w*"
    r")\b",
    re.IGNORECASE,
)


def contains_diagnosis_language(text: str) -> bool:
    return bool(_DIAGNOSIS_RE.search(text or ""))


_STATUS_TEXT: dict[LabStatus, str] = {
    LabStatus.ordered: "Your lab test has been ordered. The next step is for a sample to be taken.",
    LabStatus.sample_collected: "Your sample has been taken and is on its way to the laboratory.",
    LabStatus.in_lab: "Your sample is at the laboratory and is being processed.",
    LabStatus.resulted: (
        "The laboratory has finished your test. A doctor needs to review it before it is released to you."
    ),
    LabStatus.released: (
        "Your test is complete and has been released. Please collect it or see your doctor, "
        "who will explain what it means for you."
    ),
    LabStatus.cancelled: "This lab test was cancelled. Please contact reception to find out the next step.",
}


def _humanize_hours(hours: float) -> str:
    if hours < 1:
        return "less than an hour"
    if hours < 48:
        n = round(hours)
        return f"about {n} hour{'s' if n != 1 else ''}"
    n = round(hours / 24)
    return f"about {n} days"


def _with_safety_line(text: str) -> str:
    text = text.replace(SAFETY_LINE, "").strip()
    return f"{text} {SAFETY_LINE}" if text else SAFETY_LINE


def explain_status_fallback(lab: LabOrder) -> str:
    info = lab_status.is_stuck(lab)
    parts = [f'Status: "{lab_status.PATIENT_LABELS[lab.status]}".', _STATUS_TEXT[lab.status]]
    if lab.status not in lab_status.FINAL_STATUSES:
        parts.append(f"It has been at this step for {_humanize_hours(info['hours_in_status'])}.")
        if info["stuck"]:
            parts.append(
                "This is taking longer than we expect for this step, so it is on the hospital "
                "team's follow-up list."
            )
    return _with_safety_line(" ".join(parts))


_EXPLAIN_SYSTEM = (
    "You explain hospital lab-test WORKFLOW STATUS to a patient in Kenya in plain, kind, short English "
    "(2-4 sentences). You only know the workflow status, never the test or its result. "
    "Never interpret results, mention diseases, diagnoses, values or treatment. "
    'Reply with ONLY a JSON object: {"explanation": "..."}'
)


def explain_status(lab: LabOrder) -> tuple[str, Literal["fallback", "claude"]]:
    """Return (explanation, source). Only workflow facts are sent to Claude: no test name, no notes."""
    info = lab_status.is_stuck(lab)
    facts = {
        "status_label": lab_status.PATIENT_LABELS[lab.status],
        "is_final": lab.status in lab_status.FINAL_STATUSES,
        "time_in_status": _humanize_hours(info["hours_in_status"]),
        "taking_longer_than_expected": info["stuck"],
        "priority": lab.priority.value,
    }
    data = _claude_json(_EXPLAIN_SYSTEM, json.dumps(facts), max_tokens=300)
    if data is not None:
        try:
            text = StatusExplanation.model_validate(data).explanation.strip()
            if contains_diagnosis_language(text):
                logger.warning("Claude explanation contained clinical wording; using fallback.")
            else:
                return _with_safety_line(text), "claude"
        except ValidationError:
            logger.warning("Claude explanation failed validation; using fallback.")
    return explain_status_fallback(lab), "fallback"
