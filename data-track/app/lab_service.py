"""Builds the patient/staff-facing view of a lab order (shared by every router)."""
from __future__ import annotations

from datetime import datetime

from . import lab_state
from .models import LabOrder, utcnow


def _eta_phrase(order: LabOrder, now: datetime) -> tuple[str, str]:
    if not order.expected_ready_at:
        return "", ""
    mins = int((order.expected_ready_at - now).total_seconds() // 60)
    if mins <= 0:
        return " It should be ready any moment.", " Inapaswa kuwa tayari muda wowote."
    if mins < 90:
        return f" Expected in about {mins} minutes.", f" Inatarajiwa baada ya takriban dakika {mins}."
    hrs = round(mins / 60)
    return f" Expected in about {hrs} hours.", f" Inatarajiwa baada ya takriban saa {hrs}."


def patient_messages(order: LabOrder, h: lab_state.Health, now: datetime) -> tuple[str, str]:
    test = order.test.name
    label, label_sw, desk = lab_state.STAGE_INFO[order.status]
    if order.status == "ready":
        return (
            f"Your {test} result is ready. Please collect it from: {desk}.",
            f"Matokeo yako ya {test} yako tayari. Tafadhali yachukue kutoka: {desk}.",
        )
    if order.status == "collected":
        return f"Your {test} result was collected.", f"Matokeo yako ya {test} yamechukuliwa."
    if order.status == "cancelled":
        return (
            f"Your {test} order was cancelled. Please ask at reception.",
            f"Agizo lako la {test} limeghairiwa. Tafadhali uliza mapokezi.",
        )
    en_eta, sw_eta = (("", "") if h.stuck else _eta_phrase(order, now))
    en = f"Your {test} is: {label}.{en_eta}"
    sw = f"Kipimo chako cha {test}: {label_sw}.{sw_eta}"
    if h.stuck:
        en += " It is taking longer than usual - we have alerted the lab team."
        sw += " Inachukua muda mrefu kuliko kawaida - tumewajulisha timu ya maabara."
    return en, sw


def to_status(order: LabOrder, now: datetime | None = None) -> dict:
    now = now or utcnow()
    h = lab_state.health(order, now)
    en, sw = patient_messages(order, h, now)
    p = order.patient
    return {
        "order_id": order.id,
        "order_no": order.order_no,
        "patient_id": p.id,
        "patient_name": f"{p.first_name} {p.last_name}",
        "mrn": p.mrn,
        "test_code": order.test_code,
        "test_name": order.test.name,
        "ordered_name": order.ordered_name,
        "priority": order.priority,
        "status": order.status,
        "status_label": lab_state.STAGE_INFO[order.status][0],
        "status_updated_at": order.status_updated_at,
        "minutes_in_stage": h.minutes_in_stage,
        "stuck": h.stuck,
        "stuck_reason": h.reason,
        "current_desk": order.current_desk,
        "help_desk": order.test.desk if order.status not in ("ready", "collected") else order.current_desk,
        "expected_ready_at": order.expected_ready_at,
        "result_flag": order.result_flag,
        "timeline": lab_state.timeline(order),
        "patient_message": en,
        "patient_message_sw": sw,
    }
