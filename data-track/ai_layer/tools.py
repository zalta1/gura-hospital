"""Tools the agent may call. Authorization is enforced HERE (in code), not only in the prompt:

* Patient records are reachable only after `find_patient` verifies identity (DOB + a second identifier)
  and only for THAT patient: every patient-scoped tool checks `session.verified_patient_id`.
* Tools return the minimum necessary fields - no phone numbers, no other patients' data.
* Nothing here can write clinical data or read result values.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Any

from . import rag
from .data_client import DataAPIError, DataClient
from .rules import normalize_phone_like


@dataclass
class Session:
    id: str
    channel: str = "web"
    sender_phone: str | None = None
    language: str = "en"
    verified_patient_id: str | None = None
    verified_first_name: str | None = None
    messages: list = field(default_factory=list)
    # facts gathered across turns (used by the rule-based mode)
    facts: dict = field(default_factory=dict)
    actions: list = field(default_factory=list)


TOOL_SCHEMAS: list[dict] = [
    {
        "name": "find_patient",
        "description": ("Identify and VERIFY the person you are talking to. Needs a date of birth plus at least one of: full name, "
                        "phone number, hospital ID (e.g. GH-000123). Returns status verified | need_dob | need_more_info | not_found. "
                        "Nothing about a patient may be shared before status is verified."),
        "input_schema": {"type": "object", "properties": {
            "name": {"type": "string", "description": "Full name as the patient gave it"},
            "dob": {"type": "string", "description": "Date of birth, ISO format YYYY-MM-DD (day-first when the patient writes 12/05/1975)"},
            "phone": {"type": "string", "description": "Phone number the patient gave (or the sender number if they confirm it is theirs)"},
            "mrn": {"type": "string", "description": "Hospital ID like GH-000123"},
            "include_lab_status": {"type": "boolean", "description": "Set true when the patient is asking about lab results: on success the lab status comes back in the same step, so you can answer immediately without calling get_lab_status."}}},
    },
    {
        "name": "get_lab_status",
        "description": ("Current step of every open lab order for the VERIFIED patient: status, minutes in that step, whether it is stuck, "
                        "which desk to ask, and an expected-ready estimate. Takes no arguments - uses the verified patient."),
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "explain_test",
        "description": "Resolve any lab test name (CBC, FBC, full blood count, kipimo cha damu, typos) to the canonical test with a plain-language explanation. No patient data.",
        "input_schema": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]},
    },
    {
        "name": "search_knowledge",
        "description": "Search the hospital knowledge base (departments, doctors, visiting hours, booking rules, FAQs, test glossary). Write the query in English.",
        "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]},
    },
    {
        "name": "get_free_slots",
        "description": "List upcoming free clinic slots. Use only to give the patient an idea of availability; never promise one.",
        "input_schema": {"type": "object", "properties": {
            "clinic": {"type": "string", "description": "General Outpatient | Diabetes Clinic | Cardiology Clinic | Antenatal Clinic | Chest Clinic | Renal Clinic"},
            "date": {"type": "string", "description": "YYYY-MM-DD"}}},
    },
    {
        "name": "submit_booking_request",
        "description": "Create a booking request for staff to confirm. Include everything the patient has told you; leave out what is unknown.",
        "input_schema": {"type": "object", "properties": {
            "patient_name": {"type": "string"}, "dob": {"type": "string", "description": "YYYY-MM-DD"},
            "phone": {"type": "string"}, "reason": {"type": "string"}, "clinic": {"type": "string"},
            "preferred_date": {"type": "string", "description": "YYYY-MM-DD"},
            "preferred_time": {"type": "string", "description": "morning | afternoon | evening | HH:MM"},
            "urgency": {"type": "string", "enum": ["routine", "urgent"]}}},
    },
    {
        "name": "record_checkin",
        "description": "Record how a VERIFIED patient says they feel after a visit. A 'worse' report automatically raises a nurse callback.",
        "input_schema": {"type": "object", "properties": {
            "feeling": {"type": "string", "enum": ["better", "same", "worse"]},
            "rating": {"type": "integer", "description": "Service rating 1-5"},
            "comment": {"type": "string"}, "returned_to_hospital": {"type": "boolean"}}},
    },
    {
        "name": "flag_for_staff",
        "description": "Alert hospital staff. urgency 'emergency' for dangerous symptoms (immediate), 'normal' for stuck results or anything a human should look at.",
        "input_schema": {"type": "object", "properties": {
            "reason": {"type": "string"}, "urgency": {"type": "string", "enum": ["normal", "emergency"]}},
            "required": ["reason", "urgency"]},
    },
]


class ToolBox:
    def __init__(self, data: DataClient, session: Session):
        self.data, self.s = data, session

    # ---- dispatcher: returns (result_dict, is_error)
    def run(self, name: str, args: dict[str, Any]) -> tuple[dict, bool]:
        fn = getattr(self, f"t_{name}", None)
        if not fn:
            return {"error": f"unknown tool {name}"}, True
        try:
            out = fn(**(args or {}))
            self.s.actions.append({"tool": name, "ok": True})
            return out, False
        except PermissionError:
            return {"error": "patient not verified - call find_patient with date of birth first"}, True
        except TypeError as e:  # bad/unknown arguments from the model
            return {"error": f"bad arguments: {e}"}, True
        except DataAPIError as e:
            self.s.actions.append({"tool": name, "ok": False, "error": e.detail})
            return {"error": f"hospital system error ({e.status}); tell the patient staff will follow up"}, True
        except Exception as e:  # noqa: BLE001 - e.g. data API unreachable; a tool failure must never crash the reply path
            self.s.actions.append({"tool": name, "ok": False, "error": type(e).__name__})
            return {"error": "hospital system unreachable; tell the patient staff will follow up"}, True

    def _need_verified(self) -> str:
        if not self.s.verified_patient_id:
            raise PermissionError("patient not verified")
        return self.s.verified_patient_id

    # ---- tools
    def t_find_patient(self, name: str | None = None, dob: str | None = None, phone: str | None = None,
                       mrn: str | None = None, include_lab_status: bool = False) -> dict:
        if not (name or phone or mrn):
            return {"status": "need_more_info", "ask_for": "full name (or phone number / hospital ID)"}
        if not dob:
            return {"status": "need_dob", "ask_for": "date of birth"}
        try:
            dob_iso = date.fromisoformat(dob).isoformat()
        except ValueError:
            return {"status": "need_dob", "ask_for": "date of birth in a clear format, e.g. 12 May 1975"}
        res = self.data.patient_search(name=name, dob=dob_iso, phone=normalize_phone_like(phone), mrn=mrn)
        if not res["matches"]:
            self.s.actions.append({"tool": "find_patient", "outcome": "not_found"})
            return {"status": "not_found", "say": "I couldn't find a record with those details. Please check the spelling, or visit reception."}
        top = res["matches"][0]
        p = top["patient"]
        # A record is released only if the DOB the patient stated equals the record's DOB.
        if p["dob"] != dob_iso:
            return {"status": "not_found", "say": "I couldn't find a record with those details. Please check them, or visit reception."}
        if res["confidence"] == "ambiguous" or (len(res["matches"]) > 1 and res["matches"][1]["score"] >= top["score"] - 3
                                                and res["matches"][1]["patient"]["dob"] == dob_iso):
            return {"status": "need_more_info", "ask_for": "your phone number or hospital ID, to be sure it is your record"}
        self.s.verified_patient_id = p["id"]
        self.s.verified_first_name = p["first_name"]
        if not self.s.facts.get("lang_detected"):  # the language they are writing in beats the stored preference
            self.s.language = p.get("preferred_language") or self.s.language
        out = {"status": "verified", "patient_id": p["id"], "first_name": p["first_name"],
               "preferred_language": p.get("preferred_language")}
        if include_lab_status:  # saves a model round-trip; safe because the patient is verified at this point
            out["lab_status"] = self.t_get_lab_status()
        return out

    def t_get_lab_status(self) -> dict:
        pid = self._need_verified()
        summ = self.data.patient_summary(pid)
        orders = [{
            "test": o["test_name"], "typed_as": o.get("ordered_name"), "step": o["status_label"], "status": o["status"],
            "minutes_in_step": o["minutes_in_stage"], "stuck": o["stuck"], "stuck_reason": o["stuck_reason"],
            "desk_to_ask": o["help_desk"], "expected_ready_at": o["expected_ready_at"], "priority": o["priority"],
            "message_en": o["patient_message"], "message_sw": o["patient_message_sw"], "order_no": o["order_no"],
        } for o in summ["active_lab_orders"]]
        return {"orders": orders, "count": len(orders)} if orders else {"orders": [], "count": 0,
                                                                         "say": "No open lab orders for this patient."}

    def t_explain_test(self, name: str) -> dict:
        r = self.data.resolve_test(name)
        if not r["code"]:
            return {"found": False, "say": "Test not recognised - ask the patient to describe it or check with the lab."}
        return {"found": True, "test": r["name"], "explanation": r["explanation"], "matched_by": r["method"],
                "confidence": r["confidence"]}

    def t_search_knowledge(self, query: str) -> dict:
        hits = rag.search(query, k=3)
        return {"results": [{"source": h["metadata"].get("source") or h["metadata"].get("code"), "text": h["text"][:700]} for h in hits]}

    def t_get_free_slots(self, clinic: str | None = None, date: str | None = None) -> dict:
        slots = self.data.free_slots(clinic=clinic, on=date)[:6]
        return {"slots": [{"clinic": s["clinic"], "doctor": s["doctor"], "starts_at": s["starts_at"]} for s in slots],
                "note": "Indicative only - staff confirm the final time."}

    def t_submit_booking_request(self, patient_name: str | None = None, dob: str | None = None, phone: str | None = None,
                                 reason: str | None = None, clinic: str | None = None, preferred_date: str | None = None,
                                 preferred_time: str | None = None, urgency: str = "routine") -> dict:
        body = {"channel": self.s.channel if self.s.channel in ("sms", "whatsapp", "voice", "web", "phone") else "web",
                "raw_text": self.s.facts.get("last_user_text", "")[:1000], "language": self.s.language,
                "patient_name": patient_name, "dob": dob, "phone": phone or self.s.sender_phone, "reason": reason,
                "clinic": clinic, "preferred_date": preferred_date, "preferred_time": preferred_time, "urgency": urgency,
                "extraction": {"source": "chat-agent"}}
        out = self.data.create_booking({k: v for k, v in body.items() if v not in (None, "")})
        b = out["booking"]
        return {"booking_id": b["id"], "status": b["status"], "missing_fields": out["missing_fields"],
                "suggested_slots": [{"doctor": s["doctor"], "starts_at": s["starts_at"]} for s in out["suggested_slots"]],
                "next_step": out["reply_hint"]}

    def t_record_checkin(self, feeling: str | None = None, rating: int | None = None, comment: str | None = None,
                         returned_to_hospital: bool | None = None) -> dict:
        pid = self._need_verified()
        row = self.data.feedback({"patient_id": pid, "feeling": feeling, "rating": rating, "comment": comment,
                                  "returned_to_hospital": returned_to_hospital,
                                  "channel": self.s.channel if self.s.channel in ("sms", "whatsapp", "web", "phone", "voice") else "sms"})
        return {"recorded": True, "callback_raised": feeling == "worse" or bool(returned_to_hospital), "id": row["id"]}

    def t_flag_for_staff(self, reason: str, urgency: str = "normal") -> dict:
        emergency = urgency == "emergency"
        task = self.data.create_followup({
            "task_type": "emergency_flag" if emergency else "staff_review",
            "patient_id": self.s.verified_patient_id, "channel": "call", "due_in_minutes": 0,
            "note": reason[:300]})
        self.data.log_engagement({"patient_id": self.s.verified_patient_id, "channel": self.s.channel if self.s.channel in
                                  ("sms", "whatsapp", "web", "phone", "voice", "call", "email") else "web",
                                  "direction": "inbound", "kind": "emergency_flag" if emergency else "staff_flag",
                                  "message": reason[:500], "status": "replied", "related_type": "followup",
                                  "related_id": task["id"], "payload": {"urgency": urgency}})
        return {"flagged": True, "task_id": task["id"]}
