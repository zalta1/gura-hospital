"""Single-shot AI workflows (no conversation state): booking intake, check-in reply, clinician brief."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from . import rules
from .config import live_mode
from .data_client import DataClient
from .llm import LLM, LLMRefusal
from .prompts import BOOKING_SCHEMA, BOOKING_SYSTEM, BRIEF_SYSTEM, CHECKIN_SCHEMA, CHECKIN_SYSTEM

log = logging.getLogger("ai.workflows")
EAT = timezone(timedelta(hours=3))

SLOT_INTRO = {"en": "Possible times (staff will confirm): ", "sw": "Muda unaowezekana (wafanyakazi watathibitisha): "}
DONE = {"en": "Thank you - we have your request. ", "sw": "Asante - tumepokea ombi lako. "}
CHECKIN_REPLY = {
    "better": {"en": "So glad you're feeling better! Remember your next appointment. Thank you for choosing Gura Hospital.",
               "sw": "Tunafurahi umepata nafuu! Kumbuka miadi yako ijayo. Asante kwa kuchagua Hospitali ya Gura."},
    "same": {"en": "Thanks for letting us know. If you don't improve in a day or two, please call us or come in. A nurse may check on you.",
             "sw": "Asante kwa kutujulisha. Usipopata nafuu baada ya siku moja au mbili, tafadhali tupigie au uje hospitalini. Nesi anaweza kukupigia."},
    "worse": {"en": "I'm sorry you're not feeling well. A nurse will call you shortly. If it gets serious, come to Emergency or call 999.",
              "sw": "Pole kwa kutojisikia vizuri. Nesi atakupigia simu hivi karibuni. Hali ikiwa mbaya, njoo Dharura au piga 999."},
    "unknown": {"en": "Thank you for your reply. How are you feeling - 1 Better, 2 Same, 3 Worse?",
                "sw": "Asante kwa jibu lako. Unajisikiaje - 1 Bora, 2 Vilevile, 3 Mbaya?"},
}


def _today() -> str:
    return datetime.now(EAT).strftime("%A %Y-%m-%d")


def _fmt_slot(s: dict) -> str:
    dt = datetime.fromisoformat(s["starts_at"].replace("Z", "+00:00")).astimezone(EAT)
    return dt.strftime("%a %d %b %H:%M") + (f" ({s['doctor']})" if s.get("doctor") else "")


class Workflows:
    def __init__(self, data: DataClient | None = None, llm: LLM | None = None):
        self.data = data or DataClient()
        self.llm = llm or LLM()

    def _raise_emergency(self, note: str, patient_id: str | None = None) -> str | None:
        """Create the staff alert. Returns the task id, or None if it FAILED (callers must then not claim an alert)."""
        try:
            return self.data.create_followup({"task_type": "emergency_flag", "patient_id": patient_id, "channel": "call",
                                              "due_in_minutes": 0, "note": note})["id"]
        except Exception:  # noqa: BLE001 - the emergency advice must still go out
            log.exception("EMERGENCY FLAG FAILED: %s", note[:100])
            return None

    # ------------------------------------------------------------------ booking intake
    def extract_booking(self, text: str) -> tuple[dict, str]:
        """Returns (fields, mode). Claude when live; rules as offline mode and as degraded fallback."""
        if live_mode():
            try:
                out = self.llm.json_call(BOOKING_SYSTEM, f"Today: {_today()}\n\nMessage:\n{text}", BOOKING_SCHEMA)
                return out, "live"
            except LLMRefusal as e:
                log.warning("booking extraction refused: %s", e)
            except Exception as e:  # noqa: BLE001
                log.exception("booking extraction failed, using rules: %s", e)
        out = rules.rule_extract_booking(text, datetime.now(EAT).date())
        out["red_flag"] = False
        return out, "rules"

    def booking_intake(self, text: str, channel: str = "whatsapp", sender_phone: str | None = None,
                       language: str | None = None) -> dict:
        cats = rules.detect_emergency(text)
        ex, mode = self.extract_booking(text)
        lang = language or ex.get("language") or rules.detect_language(text)
        if cats or ex.get("red_flag"):  # safety beats booking, whichever layer caught it
            task_id = self._raise_emergency(f"Possible emergency in booking message: {text[:250]}")
            reply = rules.emergency_reply(lang, cats, alerted=bool(task_id))
            return {"mode": mode, "emergency": True, "reply": reply, "extraction": ex, "booking": None,
                    "flag_task_id": task_id, "flag_failed": task_id is None, "missing_fields": [], "suggested_slots": []}
        body = {"channel": channel if channel in ("sms", "whatsapp", "voice", "web", "phone") else "web", "raw_text": text[:2000],
                "language": lang, "patient_name": ex.get("patient_name"), "phone": ex.get("phone") or sender_phone,
                "dob": ex.get("dob"), "reason": ex.get("reason"), "clinic": ex.get("clinic"),
                "preferred_date": ex.get("preferred_date"), "preferred_time": ex.get("preferred_time"),
                "urgency": ex.get("urgency") or "routine", "confidence": ex.get("confidence"),
                "extraction": {**ex, "_mode": mode, "_model": "claude" if mode == "live" else "rules"}}
        created = self.data.create_booking({k: v for k, v in body.items() if v not in (None, "")})
        slots = created["suggested_slots"][:3]
        reply = created["reply_hint"]
        if slots and not created["missing_fields"] or (slots and created["booking"]["status"] == "pending"):
            reply = DONE[lang] + SLOT_INTRO[lang] + "; ".join(_fmt_slot(s) for s in slots)
        return {"mode": mode, "emergency": False, "reply": reply, "extraction": ex, "booking": created["booking"],
                "missing_fields": created["missing_fields"], "suggested_slots": slots,
                "patient_linked": bool(created["booking"].get("patient_id"))}

    # ------------------------------------------------------------------ post-visit check-in
    def classify_checkin(self, text: str) -> tuple[dict, str]:
        if live_mode():
            try:
                return self.llm.json_call(CHECKIN_SYSTEM, f"Patient reply:\n{text}", CHECKIN_SCHEMA), "live"
            except LLMRefusal as e:
                log.warning("check-in classification refused: %s", e)
            except Exception as e:  # noqa: BLE001
                log.exception("check-in classification failed, using rules: %s", e)
        out = rules.rule_classify_checkin(text)
        out["red_flag"] = False
        return out, "rules"

    def checkin_reply(self, patient_id: str, text: str, visit_id: str | None = None, channel: str = "sms") -> dict:
        cats = rules.detect_emergency(text)
        c, mode = self.classify_checkin(text)
        lang = c.get("language") or "en"
        if cats or c.get("red_flag"):
            task_id = self._raise_emergency(f"Emergency wording in check-in reply: {text[:250]}", patient_id)
            reply = rules.emergency_reply(lang, cats, alerted=bool(task_id))
            c["needs_callback"] = True
            c["feeling"] = c.get("feeling") or "worse"
            emergency = True
        else:
            emergency = False
            reply = CHECKIN_REPLY.get(c.get("feeling") or "unknown", CHECKIN_REPLY["unknown"])[lang]
        body = {"patient_id": patient_id, "visit_id": visit_id, "feeling": c.get("feeling"), "rating": c.get("rating"),
                "comment": text[:500], "returned_to_hospital": c.get("returned_to_hospital"),
                "channel": channel if channel in ("sms", "whatsapp", "web", "phone", "voice") else "sms"}
        fb = self.data.feedback({k: v for k, v in body.items() if v is not None})
        if c.get("needs_callback") and c.get("feeling") not in ("worse",) and not c.get("returned_to_hospital") and not emergency:
            self.data.create_followup({"task_type": "clinical_callback", "patient_id": patient_id, "channel": "call",
                                       "due_in_minutes": 60, "note": "Patient reply asks for a callback"})
        return {"mode": mode, "classification": c, "reply": reply, "emergency": emergency, "engagement_id": fb["id"]}

    # ------------------------------------------------------------------ clinician brief
    def patient_brief(self, patient_id: str) -> dict:
        summary = self.data.patient_summary(patient_id)
        same_name = self.data.patient_search(name=f'{summary["patient"]["first_name"]} {summary["patient"]["last_name"]}')
        namesakes = max(0, (same_name["matches"][0]["same_name_count"] - 1)) if same_name["matches"] else 0
        payload = {**summary, "other_patients_with_same_name": namesakes}
        if live_mode():
            try:
                import json
                text = self.llm.text_call(BRIEF_SYSTEM, json.dumps(payload, default=str)[:30000])
                return {"mode": "live", "brief": text, "namesakes": namesakes}
            except LLMRefusal as e:
                log.warning("brief refused: %s", e)
            except Exception as e:  # noqa: BLE001
                log.exception("brief failed, using template: %s", e)
        p = summary["patient"]
        L = [f"**{p['first_name']} {p['last_name']}** - DOB {p['dob']} - {p['mrn']}"]
        if namesakes:
            L.append(f"WARNING: {namesakes} other patient(s) share this name - confirm DOB/ID before acting.")
        L.append("Allergies: " + (", ".join(summary["allergies"]) or "none recorded"))
        L.append("Active problems: " + (", ".join(summary["conditions"]) or "none recorded"))
        L.append("Medications: " + (", ".join(summary["medications"]) or "none recorded"))
        L.append("Recent visits: " + ("; ".join(f"{str(v['at'])[:10]} {v['type']} - {v['reason']}" for v in summary["recent_visits"]) or "none"))
        L.append("Open labs: " + ("; ".join(f"{o['test_name']} - {o['status_label']}" + (" (STUCK)" if o["stuck"] else "")
                                          for o in summary["active_lab_orders"]) or "none"))
        L.append("AI-drafted from the hospital record - verify before acting.")
        return {"mode": "rules", "brief": "\n".join(L), "namesakes": namesakes}
