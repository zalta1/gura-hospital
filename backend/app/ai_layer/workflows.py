# Ported from xtensionlabs data-track/ai_layer/workflows.py (branch brian-terer, 3537ce9).
"""Single-shot AI workflows (no conversation state). Pure functions over text - no REST client, no DB writes.

Order is always: rules.detect_emergency FIRST -> model (live mode) -> rules fallback.
A model can add a red flag but can never remove one the rules found.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from . import catalog, rules
from .config import live_mode, model_for
from .llm import LLM, LLMError
from .prompts import BOOKING_SCHEMA, BOOKING_SYSTEM, CHECKIN_SCHEMA, CHECKIN_SYSTEM

log = logging.getLogger("ai_layer.workflows")
EAT = timezone(timedelta(hours=3))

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


def _today():
    return datetime.now(EAT).date()


# ------------------------------------------------------------------ safety
def triage(text: str, language: str | None = None) -> dict:
    """Deterministic emergency screen (EN + Kiswahili). No model involved; nothing is alerted here,
    so the reply never claims staff were alerted."""
    cats = rules.detect_emergency(text or "")
    lang = language or rules.detect_language(text or "")
    return {"emergency": bool(cats), "categories": cats, "language": lang,
            "reply": rules.emergency_reply(lang, cats, alerted=False) if cats else None, "mode": "rules"}


# ------------------------------------------------------------------ booking intake
def extract_booking(text: str, llm: LLM | None = None) -> tuple[dict, str]:
    """Returns (fields, mode). Claude when live; rules offline and as degraded fallback."""
    if live_mode() or llm is not None:
        try:
            out = (llm or LLM()).json_call(BOOKING_SYSTEM, f"Today: {_today():%A %Y-%m-%d}\n\nMessage:\n{text}",
                                           BOOKING_SCHEMA, role="extract")
            return out, "live"
        except LLMError as e:
            log.warning("booking extraction failed, using rules: %s", e)
    out = rules.rule_extract_booking(text, _today())
    out["red_flag"] = False
    return out, "rules"


def booking_intake(text: str, llm: LLM | None = None) -> dict:
    """Emergency check first, then extraction. Never books - returns a draft for staff / POST /bookings."""
    cats = rules.detect_emergency(text)
    ex, mode = extract_booking(text, llm)
    lang = ex.get("language") or rules.detect_language(text)
    emergency = bool(cats or ex.get("red_flag"))  # union: either layer can raise it, neither can clear it
    return {"mode": mode, "model": model_for("extract") if mode == "live" else None, "emergency": emergency,
            "categories": cats, "reply": rules.emergency_reply(lang, cats, alerted=False) if emergency else None,
            "extraction": ex, "language": lang, "needs_staff_review": True}


# ------------------------------------------------------------------ post-visit check-in
def classify_checkin(text: str, llm: LLM | None = None) -> dict:
    cats = rules.detect_emergency(text)
    c, mode = None, "rules"
    if live_mode() or llm is not None:
        try:
            c, mode = (llm or LLM()).json_call(CHECKIN_SYSTEM, f"Patient reply:\n{text}", CHECKIN_SCHEMA,
                                                role="extract"), "live"
        except LLMError as e:
            log.warning("check-in classification failed, using rules: %s", e)
    if c is None:
        c = rules.rule_classify_checkin(text)
        c["red_flag"] = False
    lang = c.get("language") or rules.detect_language(text)
    emergency = bool(cats or c.get("red_flag"))
    if emergency:
        c["feeling"] = "worse"
        c["needs_callback"] = True
    label = c.get("feeling") or "unknown"
    if mode == "live":
        confidence = 0.85
    elif text.strip() in ("1", "2", "3"):
        confidence = 0.95
    else:
        confidence = 0.7 if c.get("feeling") else 0.3
    reply = (rules.emergency_reply(lang, cats, alerted=False) if emergency
             else CHECKIN_REPLY[label if label in CHECKIN_REPLY else "unknown"].get(lang, CHECKIN_REPLY["unknown"]["en"]))
    return {"label": label, "confidence": confidence, "mode": mode, "emergency": emergency, "categories": cats,
            "language": lang, "needs_callback": bool(c.get("needs_callback")), "rating": c.get("rating"),
            "returned_to_hospital": c.get("returned_to_hospital"), "sentiment": c.get("sentiment") or "neutral",
            "reply": reply}


# ------------------------------------------------------------------ test alias explainer
def explain_test(name: str, language: str | None = None) -> dict:
    """'FBC' / 'full blood count' / 'kipimo cha damu' -> one canonical test + what it is FOR. Never a result."""
    lang = language if language in ("en", "sw") else rules.detect_language(name or "")
    entry, conf, method = catalog.resolve_test(name)
    if not entry:
        return {"query": name, "found": False, "match": "none", "confidence": 0.0, "code": None, "name": None,
                "category": None, "desk": None, "expected_minutes": None, "aliases": [], "language": lang,
                "explanation": ("Hatukutambua jina la kipimo hiki. Tafadhali uliza mapokezi au maabara."
                                if lang == "sw" else
                                "We could not match that test name. Please ask reception or the lab desk.")}
    why = catalog.GENERIC_EXPLANATION_SW if lang == "sw" else f"{entry['why']} {catalog.RESULT_NOTE['en']}"
    return {"query": name, "found": True, "match": method, "confidence": conf, "code": entry["code"],
            "name": entry["name"], "category": entry["category"], "desk": entry["desk"],
            "expected_minutes": entry["minutes"], "aliases": (entry["en"] + entry["sw"])[:8], "language": lang,
            "explanation": why}
