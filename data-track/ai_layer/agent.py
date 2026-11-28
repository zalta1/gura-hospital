"""Conversational agent for WhatsApp / SMS / web chat.

Pipeline per message:
  1. SAFETY: deterministic emergency check (rules.py). Emergency -> fixed reply + staff flag; the LLM is not consulted.
  2. LIVE mode: Claude tool loop (manual, so we own safety + session state).  MOCK mode: rule-based router over the SAME tools.
  3. Any model error/refusal degrades to the rule-based router - the patient always gets an answer.
"""
from __future__ import annotations

import json
import logging
import re
from datetime import date, datetime, timedelta, timezone

from . import rag, rules
from .config import live_mode, settings
from .data_client import DataClient
from .llm import LLM, LLMRefusal
from .prompts import CHAT_SYSTEM
from .tools import TOOL_SCHEMAS, Session, ToolBox

log = logging.getLogger("ai.agent")
EAT = timezone(timedelta(hours=3))
MAX_MESSAGES = 40

T = {  # tiny i18n table for the rule-based path
    "ask_dob": {"en": "Sure - to find your record safely, please tell me your full name and date of birth (e.g. 12 May 1975).",
                "sw": "Sawa - ili kupata rekodi yako kwa usalama, tafadhali niambie jina lako kamili na tarehe ya kuzaliwa (mf. 12 Mei 1975)."},
    "ask_more": {"en": "I need one more detail to be sure it's your record - your phone number or hospital ID (like GH-000123).",
                 "sw": "Nahitaji taarifa moja zaidi ili kuhakikisha ni rekodi yako - nambari yako ya simu au kitambulisho cha hospitali (mf. GH-000123)."},
    "not_found": {"en": "I couldn't find a record with those details. Please check them or visit reception.",
                  "sw": "Sikupata rekodi kwa taarifa hizo. Tafadhali hakikisha au tembelea mapokezi."},
    "no_labs": {"en": "I don't see any open lab orders for you right now. If you expected one, please ask at reception.",
                "sw": "Sioni vipimo vyovyote vinavyosubiri kwa sasa. Ikiwa ulitarajia, tafadhali uliza mapokezi."},
    "hi_name": {"en": "Hello {n}.", "sw": "Habari {n}."},
    "ask": {"en": "I can help with lab results, appointments, and hospital information. What do you need?",
            "sw": "Naweza kukusaidia na matokeo ya vipimo, miadi, na taarifa za hospitali. Unahitaji nini?"},
    "stuck": {"en": "Sorry for the delay - I've alerted the lab team.", "sw": "Pole kwa kuchelewa - nimewajulisha timu ya maabara."},
    "fallback_kb": {"en": "From our hospital information: ", "sw": "Kutoka taarifa za hospitali (kwa Kiingereza): "},
    "no_kb": {"en": "I'm not sure - I'll ask our staff to get back to you.", "sw": "Sina uhakika - nitaomba wafanyakazi wetu wakujibu."},
    "booked": {"en": "Thank you - I've sent your request to our booking team and they will confirm a time shortly.",
               "sw": "Asante - nimetuma ombi lako kwa timu yetu ya miadi na watakuthibitishia muda hivi karibuni."},
    "err": {"en": "Sorry, I'm having trouble reaching our systems. A staff member will follow up with you.",
            "sw": "Pole, ninapata shida kufikia mifumo yetu. Mfanyakazi atakufuatilia."},
}
MRN_RE = re.compile(r"\bGH-?\s?\d{3,7}\b", re.I)


def _tr(key: str, lang: str, **kw) -> str:
    return T[key].get(lang, T[key]["en"]).format(**kw)


class ChatAgent:
    def __init__(self, data: DataClient | None = None, llm: LLM | None = None):
        self.data = data or DataClient()
        self.llm = llm or LLM()
        self.sessions: dict[str, Session] = {}

    # ------------------------------------------------------------------ public
    def get_session(self, sid: str, channel: str, sender_phone: str | None, language: str | None) -> Session:
        s = self.sessions.get(sid)
        if not s:
            s = self.sessions[sid] = Session(id=sid, channel=channel, sender_phone=sender_phone, language=language or "en")
        s.channel = channel or s.channel
        s.sender_phone = sender_phone or s.sender_phone
        return s

    def respond(self, sid: str, text: str, channel: str = "web", sender_phone: str | None = None,
                language: str | None = None) -> dict:
        s = self.get_session(sid, channel, sender_phone, language)
        s.facts["last_user_text"] = text
        s.actions = []
        if language:
            lang = language
            s.facts["lang_detected"] = True
        elif len(re.findall(r"[A-Za-z']+", text)) >= 3:  # too little text carries no language signal
            lang = rules.detect_language(text)
            s.facts["lang_detected"] = True
        else:
            lang = s.language
        s.language = lang
        tb = ToolBox(self.data, s)

        # 1. safety first - independent of any model
        cats = rules.detect_emergency(text)
        if cats:
            _, flag_err = tb.run("flag_for_staff", {"reason": f"Emergency keywords ({', '.join(cats)}): {text[:200]}",
                                                    "urgency": "emergency"})
            if flag_err:  # the patient still gets the emergency advice, but we must not claim staff were alerted
                log.error("EMERGENCY FLAG FAILED for session %s categories=%s", sid, cats)
            reply = rules.emergency_reply(lang, cats, alerted=not flag_err)
            return self._out(s, reply, mode="safety", categories=cats)

        # 2. live Claude loop, 3. degrade gracefully
        if live_mode():
            try:
                reply = self._live_turn(s, tb, text)
                return self._out(s, reply, mode="live")
            except LLMRefusal as e:
                log.warning("refusal: %s", e)
            except Exception as e:  # noqa: BLE001 - never leave a patient without an answer
                log.exception("live turn failed, using rule-based path: %s", e)
        reply = self._rule_turn(s, tb, text)
        return self._out(s, reply, mode="rules")

    # ------------------------------------------------------------------ live
    def _live_turn(self, s: Session, tb: ToolBox, text: str) -> str:
        today = datetime.now(EAT).strftime("%A %Y-%m-%d")
        ctx = f"[context: today={today}; channel={s.channel}; sender_phone={'known' if s.sender_phone else 'unknown'}]"
        s.messages.append({"role": "user", "content": f"{ctx}\n{text}"})
        self._trim(s.messages)
        for _ in range(settings.max_tool_rounds):
            resp = self.llm.create(role="chat", max_tokens=4000, system=CHAT_SYSTEM, tools=TOOL_SCHEMAS, messages=s.messages,
                                   output_config={"effort": settings.ai_chat_effort})
            s.messages.append({"role": "assistant", "content": resp.content})  # keep thinking blocks unchanged
            uses = [b for b in resp.content if b.type == "tool_use"]
            if not uses:
                return "".join(b.text for b in resp.content if b.type == "text").strip() or _tr("ask", s.language)
            results = []
            for u in uses:
                out, is_err = tb.run(u.name, dict(u.input))
                results.append({"type": "tool_result", "tool_use_id": u.id, "content": json.dumps(out, default=str),
                                **({"is_error": True} if is_err else {})})
            s.messages.append({"role": "user", "content": results})  # ALL results in one message
        return _tr("err", s.language)

    @staticmethod
    def _trim(messages: list) -> None:
        """Keep history bounded without splitting tool_use/tool_result pairs: cut only at a plain user turn."""
        while len(messages) > MAX_MESSAGES:
            cut = next((i for i in range(1, len(messages)) if messages[i]["role"] == "user" and isinstance(messages[i]["content"], str)), None)
            if cut is None:
                break
            del messages[:cut]

    # ------------------------------------------------------------------ rule-based (offline / degraded)
    def _rule_turn(self, s: Session, tb: ToolBox, text: str) -> str:
        lang, low = s.language, text.lower()
        ex = rules.rule_extract_booking(text, datetime.now(EAT).date())
        mrn = MRN_RE.search(text)
        for k, v in (("name", ex["patient_name"]), ("dob", ex["dob"]), ("phone", ex["phone"]), ("mrn", mrn.group(0).replace(" ", "").upper() if mrn else None)):
            if v:
                s.facts[k] = v
        is_lab = re.search(r"result|matokeo|\blab\b|kipimo|vipimo|\bcbc\b|\bfbc\b|blood count|hba1c|lipid|where is my|status", low)
        is_booking = re.search(r"book|appointment|miadi|naomba kuona|nataka kuona|see (a |the )?doctor|schedule|reschedule|kuona daktari", low)

        if is_lab and not is_booking:
            return self._lab_flow(s, tb)
        if is_booking:
            args = {k: ex[k] for k in ("patient_name", "dob", "phone", "reason", "clinic", "preferred_date", "preferred_time", "urgency") if ex[k]}
            out, err = tb.run("submit_booking_request", args)
            if err:
                return _tr("err", lang)
            msg = out["next_step"] if out["missing_fields"] and out["status"] == "needs_info" else _tr("booked", lang)
            return msg
        if s.facts.get("awaiting") == "lab" and (ex["dob"] or ex["patient_name"] or mrn or ex["phone"]):
            return self._lab_flow(s, tb)
        hits = rag.search(text, k=1)
        if hits and hits[0]["score"] > 1.0:
            plain = re.sub(r"[#*_`>]+", "", hits[0]["text"])
            plain = re.sub(r"\s*\n\s*-?\s*", " | ", plain).strip(" |")
            return _tr("fallback_kb", lang) + plain[:400]
        return _tr("ask", lang) if not hits else _tr("no_kb", lang)

    def _lab_flow(self, s: Session, tb: ToolBox) -> str:
        lang = s.language
        s.facts["awaiting"] = "lab"
        if not s.verified_patient_id:
            f = s.facts
            ident = {"name": f.get("name"), "dob": f.get("dob"), "mrn": f.get("mrn"),
                     "phone": f.get("phone") or (s.sender_phone if f.get("name") is None and not f.get("mrn") else None)}
            out, err = tb.run("find_patient", {k: v for k, v in ident.items() if v})
            if err:
                return _tr("err", lang)
            st = out["status"]
            if st == "need_dob":
                return _tr("ask_dob", lang)
            if st == "need_more_info":
                return _tr("ask_more", lang) if f.get("dob") else _tr("ask_dob", lang)
            if st == "not_found":
                return _tr("not_found", lang)
        out, err = tb.run("get_lab_status", {})
        s.facts.pop("awaiting", None)
        if err:
            return _tr("err", lang)
        if not out["orders"]:
            return _tr("no_labs", lang)
        lines = [_tr("hi_name", lang, n=s.verified_first_name or "")]
        stuck = False
        for o in out["orders"]:
            lines.append("- " + (o["message_sw"] if lang == "sw" else o["message_en"]))
            stuck = stuck or o["stuck"]
        if stuck:
            tb.run("flag_for_staff", {"reason": "Patient asked about a stuck lab result: " + "; ".join(
                f'{o["order_no"]} {o["test"]} ({o["stuck_reason"]})' for o in out["orders"] if o["stuck"])[:280], "urgency": "normal"})
            lines.append(_tr("stuck", lang))
        return "\n".join(lines)

    # ------------------------------------------------------------------
    def _out(self, s: Session, reply: str, mode: str, flagged: bool = False, categories: list | None = None) -> dict:
        return {"reply": reply, "language": s.language, "mode": mode, "verified": bool(s.verified_patient_id),
                "flagged": flagged or any(a.get("tool") == "flag_for_staff" and a.get("ok") for a in s.actions),
                "flag_failed": any(a.get("tool") == "flag_for_staff" and not a.get("ok") for a in s.actions),
                "actions": s.actions, "emergency_categories": categories or []}
