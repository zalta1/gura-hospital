"""Gura Care Track B service: server port of src/lib/trackb/local-store.ts.

Each operation loads the (small, demo-sized) Track B tables into camelCase dicts, runs the same logic as
the browser demo store, and writes changed rows back. The returned dicts match src/lib/trackb/types.ts
exactly, so the admin UI renders live data unchanged.

Nothing here sends a real SMS, call or email: "sent" means written to the simulated outbox. No diagnosis
is produced; reply triage only routes messages to staff.
"""
from __future__ import annotations

import json
import random
import re
import string
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.db.models_trackb import (
    TRACKB_MODELS,
    TrackbAlert,
    TrackbAppointment,
    TrackbAttendee,
    TrackbCamp,
    TrackbJourney,
    TrackbMessage,
    TrackbPatient,
    TrackbStep,
)
from app.services.trackb_rules import (
    EMERGENCY_NUMBER,
    classify_reply,
    evaluate_risk_flags,
    render_draft_holding,
    render_template,
)

DATA_DIR = Path(__file__).resolve().parent.parent / "data" / "trackb"
NAIROBI = timezone(timedelta(hours=3), "Africa/Nairobi")

# collection name -> ORM model
COLLECTIONS: dict[str, type] = {
    "patients": TrackbPatient,
    "appointments": TrackbAppointment,
    "journeys": TrackbJourney,
    "steps": TrackbStep,
    "messages": TrackbMessage,
    "alerts": TrackbAlert,
    "camps": TrackbCamp,
    "attendees": TrackbAttendee,
}


class TrackbError(AppError):
    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message, status_code)


# ------------------------------------------------------------------ time + ids

def _iso(dt: datetime) -> str:
    """Same format as JS Date.toISOString(): 2026-11-29T10:00:00.000Z."""
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def now_iso() -> str:
    return _iso(datetime.now(timezone.utc))


def _parse(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def new_id(prefix: str) -> str:
    n = int(time.time() * 1000)
    b36 = ""
    while n:
        n, r = divmod(n, 36)
        b36 = (string.digits + string.ascii_lowercase)[r] + b36
    rnd = "".join(random.choices(string.digits + string.ascii_lowercase, k=4))
    return f"tb-{prefix}-{b36}{rnd}"


# ------------------------------------------------------------------ camel <-> snake

_CAMEL = re.compile(r"(?<!^)(?=[A-Z])")


def _snake(key: str) -> str:
    return _CAMEL.sub("_", key).lower()


def _camel(key: str) -> str:
    head, *rest = key.split("_")
    return head + "".join(p.title() for p in rest)


def _row_to_dict(row: Any) -> dict[str, Any]:
    return {_camel(c.key): getattr(row, c.key) for c in row.__table__.columns}


# ------------------------------------------------------------------ store

@dataclass
class Store:
    patients: list[dict] = field(default_factory=list)
    appointments: list[dict] = field(default_factory=list)
    journeys: list[dict] = field(default_factory=list)
    steps: list[dict] = field(default_factory=list)
    messages: list[dict] = field(default_factory=list)
    alerts: list[dict] = field(default_factory=list)
    camps: list[dict] = field(default_factory=list)
    attendees: list[dict] = field(default_factory=list)


def _schedules() -> dict[str, list[dict]]:
    return json.loads((DATA_DIR / "dashboard.json").read_text(encoding="utf-8"))["scheduleOffsetsHours"]


def _dashboard_cfg() -> dict:
    return json.loads((DATA_DIR / "dashboard.json").read_text(encoding="utf-8"))


_REL = re.compile(r"^@([+-]\d+)([mhd])$")


def _resolve(value: Any, now: datetime) -> Any:
    if isinstance(value, str):
        m = _REL.match(value)
        if not m:
            return value
        n = int(m.group(1))
        delta = {"m": timedelta(minutes=n), "h": timedelta(hours=n), "d": timedelta(days=n)}[m.group(2)]
        return _iso(now + delta)
    if isinstance(value, list):
        return [_resolve(v, now) for v in value]
    if isinstance(value, dict):
        return {k: _resolve(v, now) for k, v in value.items()}
    return value


def build_seed() -> Store:
    now = datetime.now(timezone.utc)

    def load(name: str) -> Any:
        return _resolve(json.loads((DATA_DIR / f"{name}.json").read_text(encoding="utf-8")), now)

    patients = load("patients")
    journeys_raw = load("journeys")
    camps = load("camps")
    by_patient = {p["id"]: p for p in patients}
    by_camp = {c["id"]: c for c in camps}
    journey_camp = {j["id"]: j.get("campId") for j in journeys_raw["journeys"]}

    messages = []
    for raw in load("messages"):
        m = dict(raw)
        template = m.pop("template", None)
        body = m.get("body") or ""
        patient = by_patient.get(m["patientId"])
        if template and patient:
            camp_id = journey_camp.get(m.get("journeyId")) if m.get("journeyId") else None
            camp = by_camp.get(camp_id) if camp_id else None
            body = render_template(template, patient["language"], patient["displayName"], camp["name"] if camp else "")
        m["body"] = body
        messages.append(m)

    attendees = []
    for a in load("attendees"):
        a = dict(a)
        a["riskFlags"] = evaluate_risk_flags(a.get("systolic"), a.get("diastolic"), a.get("glucose"))
        attendees.append(a)

    return Store(
        patients=patients,
        appointments=load("appointments"),
        journeys=journeys_raw["journeys"],
        steps=journeys_raw["steps"],
        messages=messages,
        alerts=load("alerts"),
        camps=camps,
        attendees=attendees,
    )


def _ensure_tables(db: Session) -> None:
    bind = db.get_bind()
    for model in TRACKB_MODELS:
        model.__table__.create(bind=bind, checkfirst=True)


def _write_all(db: Session, store: Store) -> None:
    for name, model in COLLECTIONS.items():
        cols = {c.key for c in model.__table__.columns}
        for item in getattr(store, name):
            db.add(model(**{_snake(k): v for k, v in item.items() if _snake(k) in cols}))
    db.flush()


def seed(db: Session, *, reset: bool = False) -> bool:
    """Seed Track B tables. Idempotent: skips if data exists unless reset=True (Track B tables only)."""
    _ensure_tables(db)
    if reset:
        for model in TRACKB_MODELS:
            db.execute(delete(model))
        db.flush()
    elif db.scalar(select(func.count()).select_from(TrackbPatient)):
        return False
    _write_all(db, build_seed())
    return True


def load(db: Session) -> Store:
    seed(db)  # auto-seed on first request if empty
    store = Store()
    for name, model in COLLECTIONS.items():
        setattr(store, name, [_row_to_dict(r) for r in db.scalars(select(model)).all()])
    return store


def save(db: Session, store: Store) -> None:
    for name, model in COLLECTIONS.items():
        cols = {c.key for c in model.__table__.columns}
        for item in getattr(store, name):
            values = {_snake(k): v for k, v in item.items() if _snake(k) in cols}
            row = db.get(model, values["id"])
            if row is None:
                db.add(model(**values))
                continue
            for k, v in values.items():
                if getattr(row, k) != v:
                    setattr(row, k, v)
    db.flush()


# ------------------------------------------------------------------ helpers (mirror local-store.ts)

def _must(value: Any, what: str) -> Any:
    if value is None:
        raise TrackbError(f"{what} not found", 404)
    return value


def _find(items: list[dict], **kw: Any) -> dict | None:
    return next((i for i in items if all(i.get(k) == v for k, v in kw.items())), None)


def _patient(s: Store, pid: str) -> dict:
    return _must(_find(s.patients, id=pid), "Patient")


def _journey(s: Store, jid: str) -> dict:
    return _must(_find(s.journeys, id=jid), "Journey")


def _camp_name(s: Store, j: dict) -> str:
    if not j.get("campId"):
        return ""
    c = _find(s.camps, id=j["campId"])
    return c["name"] if c else ""


def _attendee_for_journey(s: Store, jid: str) -> dict | None:
    return _find(s.attendees, journeyId=jid)


def _next_pending(s: Store, jid: str) -> dict | None:
    pending = [st for st in s.steps if st["journeyId"] == jid and st["status"] == "pending"]
    return min(pending, key=lambda st: st["dueAt"]) if pending else None


def _list_item(s: Store, j: dict) -> dict:
    return {
        **j,
        "patient": _patient(s, j["patientId"]),
        "nextStep": _next_pending(s, j["id"]),
        "pendingDrafts": sum(1 for m in s.messages if m["journeyId"] == j["id"] and m["status"] == "draft"),
    }


def _push_message(s: Store, **m: Any) -> dict:
    msg = {
        "id": new_id("msg"),
        "patientId": m["patientId"],
        "journeyId": m.get("journeyId"),
        "direction": m["direction"],
        "channel": m.get("channel", "sms"),
        "body": m["body"],
        "intent": m.get("intent"),
        "sentiment": m.get("sentiment"),
        "redFlag": m.get("redFlag", False),
        "status": m["status"],
        "author": m["author"],
        "draftReason": m.get("draftReason"),
        "createdAt": now_iso(),
    }
    s.messages.append(msg)
    return msg


def _send_template(s: Store, journey: dict, template: str, channel: str = "sms") -> dict:
    patient = _patient(s, journey["patientId"])
    body = render_template(template, patient["language"], patient["displayName"], _camp_name(s, journey))
    journey["lastContactAt"] = now_iso()
    return _push_message(
        s, patientId=patient["id"], journeyId=journey["id"], direction="out", channel=channel, body=body,
        status="sent", author="template",
    )


def _skip_pending(s: Store, jid: str, note: str) -> None:
    for st in s.steps:
        if st["journeyId"] == jid and st["status"] == "pending":
            st["status"] = "skipped"
            st["note"] = note


def _assert_can_contact(patient: dict) -> None:
    if patient["consent"] != "given":
        raise TrackbError(
            "This patient has withdrawn contact consent. Messages are blocked."
            if patient["consent"] == "withdrawn"
            else "No contact consent on file. Record consent before any outreach."
        )


def _deliver_step(s: Store, step: dict) -> None:
    journey = _journey(s, step["journeyId"])
    patient = _patient(s, journey["patientId"])
    if patient["consent"] != "given":
        step["status"] = "skipped"
        step["note"] = "No contact consent"
        return
    _send_template(s, journey, step["template"], step["channel"])
    step["status"] = "sent"
    step["sentAt"] = now_iso()
    att = _attendee_for_journey(s, journey["id"])
    if att:
        att["attempts"] += 1
        if att["outreachStatus"] == "not_started":
            att["outreachStatus"] = "reached"


def _finish_if_done(s: Store, journey: dict) -> None:
    if journey["status"] != "active" or _next_pending(s, journey["id"]):
        return
    replied = any(m["journeyId"] == journey["id"] and m["direction"] == "in" for m in s.messages)
    journey["status"] = "completed"
    journey["endedReason"] = "All scheduled steps sent" if replied else "No response after final reminder"
    att = _attendee_for_journey(s, journey["id"])
    if att and not replied and att["outreachStatus"] == "reached":
        att["outreachStatus"] = "lost"


def _create_journey(s: Store, *, patient_id: str, jtype: str, appointment_id: str | None,
                    camp_id: str | None, before_first_send=None) -> dict:
    journey = {
        "id": new_id("jrn"), "patientId": patient_id, "appointmentId": appointment_id, "campId": camp_id,
        "type": jtype, "status": "active", "endedReason": None, "createdAt": now_iso(), "lastContactAt": None,
    }
    s.journeys.append(journey)
    start = datetime.now(timezone.utc)
    steps = [
        {
            "id": new_id("stp"), "journeyId": journey["id"],
            "dueAt": _iso(start + timedelta(hours=e["offsetHours"])), "template": e["template"],
            "channel": e["channel"], "requiresApproval": False, "status": "pending", "sentAt": None, "note": None,
        }
        for e in _schedules()[jtype]
    ]
    s.steps.extend(steps)
    if before_first_send:
        before_first_send(journey)
    if steps:
        _deliver_step(s, steps[0])
    return journey


def _recency(j: dict) -> str:
    return j.get("lastContactAt") or j["createdAt"]


# ------------------------------------------------------------------ dashboard + journeys

def get_dashboard(db: Session) -> dict:
    s = load(db)
    sent_j: set[str] = set()
    replied_j: set[str] = set()
    sent = replies = 0
    for m in s.messages:
        if m["direction"] == "out" and m["status"] == "sent":
            sent += 1
            if m["journeyId"]:
                sent_j.add(m["journeyId"])
        if m["direction"] == "in":
            replies += 1
            if m["journeyId"]:
                replied_j.add(m["journeyId"])
    days = _dashboard_cfg()["trendDays"]
    today = datetime.now(NAIROBI).date()
    trend = [{"date": (today - timedelta(days=i)).isoformat(), "sent": 0, "replies": 0} for i in range(days - 1, -1, -1)]
    idx = {t["date"]: t for t in trend}
    for m in s.messages:
        b = idx.get(_parse(m["createdAt"]).astimezone(NAIROBI).date().isoformat())
        if not b:
            continue
        if m["direction"] == "out" and m["status"] == "sent":
            b["sent"] += 1
        if m["direction"] == "in":
            b["replies"] += 1
    return {
        "kpis": {
            "activeJourneys": sum(1 for j in s.journeys if j["status"] == "active"),
            "messagesSent": sent,
            "patientReplies": replies,
            "responseRate": 0 if not sent_j else len(replied_j) / len(sent_j),
            "openAlerts": sum(1 for a in s.alerts if a["status"] != "resolved"),
        },
        "recentJourneys": [_list_item(s, j) for j in sorted(s.journeys, key=_recency, reverse=True)[:6]],
        "trend": trend,
    }


def list_journeys(db: Session, status: str | None = None, jtype: str | None = None, search: str | None = None) -> list[dict]:
    s = load(db)
    needle = (search or "").strip().lower()
    items = [
        _list_item(s, j) for j in s.journeys
        if (not status or status == "all" or j["status"] == status) and (not jtype or jtype == "all" or j["type"] == jtype)
    ]
    items = [
        i for i in items
        if not needle or needle in i["patient"]["ref"].lower() or needle in i["patient"]["displayName"].lower()
    ]
    return sorted(items, key=_recency, reverse=True)


def get_journey(db: Session, jid: str) -> dict | None:
    s = load(db)
    j = _find(s.journeys, id=jid)
    if not j:
        return None
    return {
        "journey": j,
        "patient": _patient(s, j["patientId"]),
        "steps": sorted([st for st in s.steps if st["journeyId"] == jid], key=lambda x: x["dueAt"]),
        "messages": sorted([m for m in s.messages if m["journeyId"] == jid], key=lambda x: x["createdAt"]),
        "alerts": [a for a in s.alerts if a["journeyId"] == jid],
        "camp": _find(s.camps, id=j["campId"]) if j.get("campId") else None,
    }


def list_eligible_appointments(db: Session) -> list[dict]:
    s = load(db)
    out = []
    for a in s.appointments:
        existing = _find(s.journeys, appointmentId=a["id"])
        out.append({**a, "patient": _patient(s, a["patientId"]), "existingJourneyId": existing["id"] if existing else None})
    return sorted(out, key=lambda x: x["dischargedAt"], reverse=True)


def start_discharge_journey(db: Session, appointment_id: str) -> dict:
    s = load(db)
    appt = _must(_find(s.appointments, id=appointment_id), "Appointment")
    if _find(s.journeys, appointmentId=appointment_id):
        raise TrackbError("A follow-up journey already exists for this discharge.", 409)
    _assert_can_contact(_patient(s, appt["patientId"]))
    j = _create_journey(s, patient_id=appt["patientId"], jtype="discharge", appointment_id=appointment_id, camp_id=None)
    save(db, s)
    return j


def send_staff_message(db: Session, jid: str, body: str) -> dict:
    text = (body or "").strip()
    if not text:
        raise TrackbError("Message is empty.")
    s = load(db)
    j = _journey(s, jid)
    patient = _patient(s, j["patientId"])
    _assert_can_contact(patient)
    if j["status"] == "stopped":
        raise TrackbError("This journey is stopped. Messages are blocked.")
    j["lastContactAt"] = now_iso()
    msg = _push_message(s, patientId=patient["id"], journeyId=jid, direction="out", body=text, status="sent", author="staff")
    save(db, s)
    return msg


def approve_draft(db: Session, message_id: str, edited_body: str) -> dict:
    s = load(db)
    msg = _must(_find(s.messages, id=message_id), "Draft")
    if msg["status"] != "draft":
        raise TrackbError("This draft has already been handled.", 409)
    _assert_can_contact(_patient(s, msg["patientId"]))
    text = (edited_body or "").strip()
    if not text:
        raise TrackbError("Draft is empty.")
    msg["body"] = text
    msg["status"] = "sent"
    msg["createdAt"] = now_iso()
    if msg["journeyId"]:
        _journey(s, msg["journeyId"])["lastContactAt"] = msg["createdAt"]
    save(db, s)
    return msg


def reject_draft(db: Session, message_id: str) -> None:
    s = load(db)
    msg = _must(_find(s.messages, id=message_id), "Draft")
    if msg["status"] != "draft":
        raise TrackbError("This draft has already been handled.", 409)
    msg["status"] = "rejected"
    save(db, s)


def pause_journey(db: Session, jid: str) -> None:
    s = load(db)
    j = _journey(s, jid)
    if j["status"] != "active":
        raise TrackbError("Only active journeys can be paused.")
    j["status"] = "paused"
    j["endedReason"] = "Paused by staff"
    save(db, s)


def resume_journey(db: Session, jid: str) -> None:
    s = load(db)
    j = _journey(s, jid)
    if j["status"] != "paused":
        raise TrackbError("Only paused journeys can be resumed.")
    _assert_can_contact(_patient(s, j["patientId"]))
    j["status"] = "active"
    j["endedReason"] = None
    save(db, s)


def stop_journey(db: Session, jid: str, reason: str) -> None:
    s = load(db)
    j = _journey(s, jid)
    if j["status"] in ("stopped", "completed"):
        raise TrackbError("This journey has already ended.")
    j["status"] = "stopped"
    j["endedReason"] = (reason or "").strip() or "Stopped by staff"
    _skip_pending(s, jid, "Journey stopped by staff")
    save(db, s)


# ------------------------------------------------------------------ simulated channel

def send_next_step_now(db: Session, jid: str) -> dict:
    s = load(db)
    j = _journey(s, jid)
    if j["status"] != "active":
        raise TrackbError(f"Journey is {j['status']}; automated steps are not sent.")
    step = _next_pending(s, jid)
    if not step:
        raise TrackbError("No scheduled steps left on this journey.")
    _deliver_step(s, step)
    _finish_if_done(s, j)
    save(db, s)
    return step


def run_due_steps(db: Session) -> int:
    s = load(db)
    now = now_iso()
    sent = 0
    for j in [x for x in s.journeys if x["status"] == "active"]:
        for st in [x for x in s.steps if x["journeyId"] == j["id"] and x["status"] == "pending" and x["dueAt"] <= now]:
            _deliver_step(s, st)
            if st["status"] == "sent":
                sent += 1
        _finish_if_done(s, j)
    save(db, s)
    return sent


def receive_inbound_reply(db: Session, jid: str, body: str, channel: str = "sms") -> dict:
    text = (body or "").strip()
    if not text:
        raise TrackbError("Reply is empty.")
    s = load(db)
    journey = _journey(s, jid)
    patient = _patient(s, journey["patientId"])
    c = classify_reply(text)
    inbound = _push_message(
        s, patientId=patient["id"], journeyId=jid, direction="in", channel=channel, body=text, intent=c["intent"],
        sentiment=c["sentiment"], redFlag=c["redFlag"], status="received", author="patient",
    )
    journey["lastContactAt"] = inbound["createdAt"]

    att = _attendee_for_journey(s, jid)
    if att and att["outreachStatus"] != "booked":
        att["outreachStatus"] = "replied"
    for st in s.steps:
        if st["journeyId"] == jid and st["status"] == "pending" and st["template"] == "camp_reminder":
            st["status"] = "skipped"
            st["note"] = "Patient already replied"

    auto_reply = draft = alert = None

    def raise_alert(severity: str, reason: str) -> dict:
        a = {
            "id": new_id("alt"), "patientId": patient["id"], "journeyId": jid, "sourceMessageId": inbound["id"],
            "reason": reason, "severity": severity, "status": "open", "assignedTo": None, "notes": [],
            "createdAt": now_iso(), "acknowledgedAt": None, "resolvedAt": None,
        }
        s.alerts.append(a)
        return a

    can_auto = patient["consent"] == "given" and journey["status"] != "stopped"
    intent = c["intent"]
    if intent == "emergency":
        auto_reply = _send_template(s, journey, "emergency", "sms" if channel == "voice" else channel)
        alert = raise_alert(
            "emergency",
            f'Red-flag words in patient reply ("{c["matched"]}"). Emergency instruction ({EMERGENCY_NUMBER}) sent automatically.',
        )
        if journey["status"] == "active":
            journey["status"] = "paused"
            journey["endedReason"] = "Paused automatically: emergency alert open"
    elif intent == "concern":
        if can_auto:
            auto_reply = _send_template(s, journey, "ack_concern")
        alert = raise_alert("high", f'Patient reported a concern ("{c["matched"]}") — needs nurse review')
    elif intent == "nurse_call":
        if can_auto:
            auto_reply = _send_template(s, journey, "nurse_callback", channel)
        alert = raise_alert("medium", "Patient asked to speak with a nurse (pressed 2)")
    elif intent == "book":
        if can_auto:
            auto_reply = _send_template(s, journey, "booking_confirmed")
        alert = raise_alert("low", "Follow-up visit requested — call the patient to confirm a time")
        if att:
            att["outreachStatus"] = "booked"
        if journey["type"] == "camp":
            _skip_pending(s, jid, "Follow-up visit requested")
            journey["status"] = "completed"
            journey["endedReason"] = "Follow-up visit requested"
    elif intent == "stop":
        if patient["consent"] == "given":
            auto_reply = _send_template(s, journey, "stop_confirmed")
        patient["consent"] = "withdrawn"
        patient["consentAt"] = now_iso()
        journey["status"] = "stopped"
        journey["endedReason"] = "Patient opted out (consent withdrawn)"
        _skip_pending(s, jid, "Consent withdrawn")
    elif intent == "update":
        if can_auto:
            auto_reply = _send_template(s, journey, "thanks_positive")
    else:
        draft = _push_message(
            s, patientId=patient["id"], journeyId=jid, direction="out", channel="sms",
            body=render_draft_holding(patient["language"], patient["displayName"]), status="draft",
            author="ai_draft", draftReason="Free-form patient question — needs staff approval before sending",
        )
    save(db, s)
    return {"inbound": inbound, "autoReply": auto_reply, "draft": draft, "alert": alert}


def press_keypad(db: Session, jid: str, digit: str) -> dict:
    return receive_inbound_reply(db, jid, "STOP" if digit == "9" else digit, "voice")


# ------------------------------------------------------------------ alerts

_SEV = {"emergency": 0, "high": 1, "medium": 2, "low": 3}
_STAT = {"open": 0, "acknowledged": 1, "resolved": 2}


def list_alerts(db: Session) -> list[dict]:
    s = load(db)
    items = [
        {
            **a,
            "patient": _patient(s, a["patientId"]),
            "sourceMessage": _find(s.messages, id=a["sourceMessageId"]) if a.get("sourceMessageId") else None,
            "journey": _find(s.journeys, id=a["journeyId"]) if a.get("journeyId") else None,
        }
        for a in s.alerts
    ]
    items.sort(key=lambda a: a["createdAt"], reverse=True)
    items.sort(key=lambda a: (_STAT[a["status"]], _SEV[a["severity"]]))
    return items


def _alert(s: Store, aid: str) -> dict:
    return _must(_find(s.alerts, id=aid), "Alert")


def acknowledge_alert(db: Session, aid: str, by: str) -> None:
    s = load(db)
    a = _alert(s, aid)
    if a["status"] != "open":
        raise TrackbError("Alert is already acknowledged.")
    a["status"] = "acknowledged"
    a["acknowledgedAt"] = now_iso()
    a["assignedTo"] = a["assignedTo"] or by
    save(db, s)


def assign_alert(db: Session, aid: str, assignee: str) -> None:
    s = load(db)
    _alert(s, aid)["assignedTo"] = (assignee or "").strip() or None
    save(db, s)


def add_alert_note(db: Session, aid: str, body: str, by: str) -> None:
    text = (body or "").strip()
    if not text:
        raise TrackbError("Note is empty.")
    s = load(db)
    a = _alert(s, aid)
    a["notes"] = [*(a["notes"] or []), {"by": by, "at": now_iso(), "body": text}]
    save(db, s)


def resolve_alert(db: Session, aid: str, by: str) -> None:
    s = load(db)
    a = _alert(s, aid)
    if a["status"] == "resolved":
        raise TrackbError("Alert is already resolved.")
    a["status"] = "resolved"
    a["resolvedAt"] = now_iso()
    a["acknowledgedAt"] = a["acknowledgedAt"] or a["resolvedAt"]
    a["assignedTo"] = a["assignedTo"] or by
    save(db, s)


# ------------------------------------------------------------------ camps

def list_camps(db: Session) -> list[dict]:
    s = load(db)
    out = []
    for c in s.camps:
        att = [a for a in s.attendees if a["campId"] == c["id"]]
        out.append({
            **c,
            "attendeeCount": len(att),
            "flaggedCount": sum(1 for a in att if a["riskFlags"]),
            "bookedCount": sum(1 for a in att if a["outreachStatus"] == "booked"),
        })
    return sorted(out, key=lambda c: c["heldOn"], reverse=True)


def get_camp(db: Session, camp_id: str) -> dict | None:
    s = load(db)
    camp = _find(s.camps, id=camp_id)
    if not camp:
        return None
    att = [{**a, "patient": _patient(s, a["patientId"])} for a in s.attendees if a["campId"] == camp_id]
    return {"camp": camp, "attendees": sorted(att, key=lambda a: a["createdAt"], reverse=True)}


def create_camp(db: Session, name: str, code: str, location: str, held_on: str) -> dict:
    s = load(db)
    code = code.strip().upper()
    if not code or not name.strip():
        raise TrackbError("Camp name and code are required.")
    if _find(s.camps, code=code):
        raise TrackbError(f"Camp code {code} is already in use.", 409)
    try:
        held = datetime.fromisoformat(f"{held_on[:10]}T09:00:00").replace(tzinfo=NAIROBI)
    except ValueError as exc:
        raise TrackbError("heldOn must be a date (YYYY-MM-DD).") from exc
    camp = {
        "id": new_id("camp"), "code": code, "name": name.strip(), "location": location.strip(),
        "heldOn": _iso(held), "createdAt": now_iso(),
    }
    s.camps.append(camp)
    save(db, s)
    return camp


def check_in_attendee(db: Session, camp_id: str, data: dict) -> dict:
    s = load(db)
    _must(_find(s.camps, id=camp_id), "Camp")
    name = (data.get("displayName") or "").strip()
    if not name:
        raise TrackbError("Attendee name is required.")
    now = now_iso()
    consent = bool(data.get("consent"))
    patient = {
        "id": new_id("pat"), "ref": f"GH-{3100 + len(s.patients) + 1}", "displayName": name,
        "phone": (data.get("phone") or "").strip(), "language": data.get("language") or "en",
        "consent": "given" if consent else "missing", "consentAt": now if consent else None,
    }
    s.patients.append(patient)
    sy, di, gl = data.get("systolic"), data.get("diastolic"), data.get("glucose")
    attendee = {
        "id": new_id("att"), "campId": camp_id, "patientId": patient["id"], "systolic": sy, "diastolic": di,
        "glucose": gl, "riskFlags": evaluate_risk_flags(sy, di, gl),
        "outreachStatus": "not_started" if consent else "no_consent", "journeyId": None, "attempts": 0,
        "createdAt": now,
    }
    s.attendees.append(attendee)
    save(db, s)
    return attendee


def start_camp_outreach(db: Session, camp_id: str) -> dict:
    s = load(db)
    _must(_find(s.camps, id=camp_id), "Camp")
    started = 0
    for a in [x for x in s.attendees if x["campId"] == camp_id and x["outreachStatus"] == "not_started"]:
        if _patient(s, a["patientId"])["consent"] != "given":
            a["outreachStatus"] = "no_consent"
            continue

        def link(j: dict, a: dict = a) -> None:
            a["journeyId"] = j["id"]

        _create_journey(s, patient_id=a["patientId"], jtype="camp", appointment_id=None, camp_id=camp_id,
                        before_first_send=link)
        started += 1
    skipped = sum(1 for x in s.attendees if x["campId"] == camp_id and x["outreachStatus"] == "no_consent")
    save(db, s)
    return {"started": started, "skippedNoConsent": skipped}


def get_camp_funnel(db: Session, camp_id: str) -> dict:
    s = load(db)
    att = [a for a in s.attendees if a["campId"] == camp_id]

    def st(*xs: str) -> int:
        return sum(1 for a in att if a["outreachStatus"] in xs)

    return {
        "attended": len(att),
        "consented": sum(1 for a in att if a["outreachStatus"] != "no_consent"),
        "reached": st("reached", "replied", "booked", "lost"),
        "replied": st("replied", "booked"),
        "booked": st("booked"),
        "lost": st("lost", "declined"),
    }


def get_camp_call_list(db: Session, camp_id: str) -> list[dict]:
    s = load(db)
    out = []
    for a in s.attendees:
        if a["campId"] != camp_id or a["outreachStatus"] not in ("reached", "lost"):
            continue
        outs = [m for m in s.messages if m["journeyId"] == a["journeyId"] and m["direction"] == "out" and m["status"] == "sent"]
        last = max(outs, key=lambda m: m["createdAt"]) if outs and a["journeyId"] else None
        out.append({
            "attendeeId": a["id"], "patient": _patient(s, a["patientId"]), "riskFlags": a["riskFlags"],
            "attempts": a["attempts"], "lastContactAt": last["createdAt"] if last else None,
            "journeyId": a["journeyId"], "outreachStatus": a["outreachStatus"],
        })
    return sorted(out, key=lambda e: (-len(e["riskFlags"]), -e["attempts"]))


def record_call_outcome(db: Session, attendee_id: str, outcome: str, by: str) -> None:
    if outcome not in ("no_answer", "booked", "declined"):
        raise TrackbError("Outcome must be no_answer, booked or declined.")
    s = load(db)
    a = _must(_find(s.attendees, id=attendee_id), "Attendee")
    a["attempts"] += 1
    if outcome in ("booked", "declined"):
        a["outreachStatus"] = outcome
    if a["journeyId"]:
        j = _journey(s, a["journeyId"])
        label = {"booked": "booked a visit", "declined": "declined"}.get(outcome, "no answer")
        j["lastContactAt"] = now_iso()
        _push_message(
            s, patientId=a["patientId"], journeyId=j["id"], direction="out", channel="voice",
            body=f"Staff phone call by {by}: {label}.", status="sent", author="staff",
        )
        if outcome != "no_answer" and j["status"] == "active":
            _skip_pending(s, j["id"], f"Call outcome: {label}")
            j["status"] = "completed"
            j["endedReason"] = f"Staff call: {label}"
    save(db, s)


def reset_demo(db: Session) -> None:
    seed(db, reset=True)
