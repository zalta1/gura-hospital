# Ported from xtensionlabs data-track/ai_layer/rules.py (branch brian-terer, 3537ce9).
"""Deterministic language rules: emergency detection, EN/Kiswahili heuristics, offline extraction.

Two jobs:
1. SAFETY - emergency red flags are matched here, *before and independent of* any LLM call, so a
   model outage, refusal, or prompt-injection can never suppress an emergency response.
2. OFFLINE MODE - a keyword/regex extractor + classifier that lets the whole demo (and the test
   suite) run with no API key. Live mode uses Claude; this is its safety net and baseline.
"""
from __future__ import annotations

import re
from datetime import date, timedelta

# --------------------------------------------------------------------------- emergencies
EMERGENCY_PATTERNS: dict[str, list[str]] = {
    "breathing": [r"can'?t breathe", r"cannot breathe", r"difficulty breathing", r"short(ness)? of breath",
                  r"not breathing", r"struggling to breathe", r"kupumua kwa shida", r"siwezi kupumua",
                  r"hapumui", r"anapumua kwa shida"],
    "chest_pain": [r"chest pain", r"pain in (my|the) chest", r"heart attack", r"maumivu ya kifua",
                   r"kifua kinauma", r"shambulio la moyo"],
    "unconscious": [r"unconscious", r"passed out", r"fainted", r"not responding", r"unresponsive",
                    r"amezimia", r"amezirai", r"hajitambui", r"kuzimia"],
    "seizure": [r"seizure", r"convuls", r"fitting", r"kifafa", r"degedege"],
    "bleeding": [r"bleeding (heavily|a lot|badly|profusely)", r"heavy bleeding", r"severe bleeding",
                 r"won'?t stop bleeding", r"damu nyingi", r"anavuja damu", r"kuvuja damu nyingi"],
    "stroke": [r"face (is )?droop", r"slurred speech", r"sudden weakness", r"cannot move (my|his|her) (arm|leg)",
               r"mdomo umepinda"],
    "self_harm": [r"want to die", r"kill myself", r"end my life", r"suicid", r"nataka kufa", r"kujiua",
                  r"najiua"],
    "poison_overdose": [r"overdose", r"swallowed (poison|pills)", r"poisoned", r"amekunywa sumu", r"sumu"],
    "airway_allergy": [r"throat (is )?(closing|swelling)", r"swollen (tongue|throat)", r"anaphyla"],
    "infant_danger": [r"baby (is )?(not breathing|blue|limp|unresponsive)", r"mtoto hapumui", r"mtoto amezimia"],
    "pregnancy_danger": [r"pregnan\w* .*bleeding", r"bleeding .*pregnan", r"baby (is )?not moving",
                         r"mtoto tumboni hasogei", r"naumwa uchungu .*damu"],
}
_EMERGENCY_RE = {k: [re.compile(p, re.I) for p in v] for k, v in EMERGENCY_PATTERNS.items()}


def detect_emergency(text: str) -> list[str]:
    return [cat for cat, pats in _EMERGENCY_RE.items() if any(p.search(text) for p in pats)]


EMERGENCY_REPLY = {
    "en": ("This sounds like an emergency. Please come to Gura Hospital Emergency right now or call your local "
           "emergency number (999 / 112). If you cannot travel, ask someone nearby to help you."),
    "sw": ("Hii inaonekana kuwa dharura. Tafadhali njoo Idara ya Dharura ya Hospitali ya Gura sasa hivi au piga "
           "simu ya dharura (999 / 112). Ikiwa huwezi kusafiri, mwombe mtu aliye karibu akusaidie."),
}
# Appended ONLY when the staff alert was really created - never claim an alert that did not happen.
ALERTED = {"en": " We have alerted our staff.", "sw": " Tumewajulisha wafanyakazi wetu."}


def emergency_reply(lang: str, categories: list[str], alerted: bool) -> str:
    out = EMERGENCY_REPLY.get(lang, EMERGENCY_REPLY["en"])
    if alerted:
        out += ALERTED.get(lang, ALERTED["en"])
    if "self_harm" in categories:
        out += SELF_HARM_EXTRA.get(lang, SELF_HARM_EXTRA["en"])
    return out
SELF_HARM_EXTRA = {
    "en": " You are not alone - if you are thinking of harming yourself, please tell someone near you right now.",
    "sw": " Hauko peke yako - ikiwa unafikiria kujidhuru, tafadhali mwambie mtu aliye karibu nawe sasa hivi.",
}

# --------------------------------------------------------------------------- language
SW_MARKERS = {"naomba", "habari", "nataka", "daktari", "kesho", "leo", "asubuhi", "jioni", "mchana", "miadi",
              "naitwa", "tafadhali", "asante", "wiki", "jina", "kliniki", "mtoto", "homa", "nina", "sijambo",
              "ijumaa", "jumatatu", "jumanne", "jumatano", "alhamisi", "jumamosi", "jumapili", "matokeo",
              "kipimo", "yangu", "wangu", "naumwa", "kuona", "ya", "wa", "kwa", "ni", "na", "bado", "sawa",
              "nimepata", "nafuu", "mbaya", "hospitali", "kuzaliwa", "tarehe", "nambari", "simu", "figo",
              "moyo", "sukari", "kifua", "ujauzito"}
EN_MARKERS = {"the", "i", "my", "please", "book", "appointment", "doctor", "tomorrow", "today", "morning",
              "afternoon", "result", "results", "is", "are", "have", "need", "want", "would", "like", "see",
              "for", "with", "thanks", "hello", "hi"}


def detect_language(text: str) -> str:
    words = set(re.findall(r"[a-z']+", text.lower()))
    sw, en = len(words & SW_MARKERS), len(words & EN_MARKERS)
    return "sw" if sw > en or sw >= 3 else "en"


def normalize_phone_like(p: str | None) -> str | None:
    return re.sub(r"[\s-]", "", p) if p else None


# --------------------------------------------------------------------------- extraction
PHONE_RE = re.compile(r"(?<!\d)(?:\+?254|0)[\s-]?[17]\d{2}[\s-]?\d{3}[\s-]?\d{3}(?!\d)")
MONTHS = {m: i for i, names in enumerate([
    ("jan", "january", "januari"), ("feb", "february", "februari"), ("mar", "march", "machi"),
    ("apr", "april", "aprili"), ("may", "mei"), ("jun", "june", "juni"), ("jul", "july", "julai"),
    ("aug", "august", "agosti"), ("sep", "sept", "september", "septemba"), ("oct", "october", "oktoba"),
    ("nov", "november", "novemba"), ("dec", "december", "desemba")], start=1) for m in names}
WEEKDAYS = {"monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3, "friday": 4, "saturday": 5, "sunday": 6,
            "jumatatu": 0, "jumanne": 1, "jumatano": 2, "alhamisi": 3, "ijumaa": 4, "jumamosi": 5, "jumapili": 6}
CLINIC_KEYWORDS = [
    (r"diabet|sugar|sukari|glucose", "Diabetes Clinic"),
    (r"heart|cardio|moyo|blood pressure|\bbp\b|hypertens|shinikizo", "Cardiology Clinic"),
    (r"antenatal|pregnan|ujauzito|mjamzito|clinic ya wajawazito", "Antenatal Clinic"),
    (r"asthma|cough|chest|kikohozi|kifua|pumu", "Chest Clinic"),
    (r"kidney|renal|figo", "Renal Clinic"),
]
SYMPTOM_RE = re.compile(r"(fever|homa|pain|maumivu|cough|kikohozi|rash|vomit|kutapika|diarrh|kuharisha|headache|"
                        r"kichwa|high (blood )?sugar|high bp|results? follow|review|check ?up|kupima|dizz)", re.I)
URGENT_RE = re.compile(r"\b(urgent|urgently|emergency|asap|right now|immediately|haraka|dharura|mgonjwa sana)\b", re.I)


def _parse_dob(text: str) -> str | None:
    m = re.search(r"\b(\d{4})-(\d{2})-(\d{2})\b", text)
    if m:
        return m.group(0)
    m = re.search(r"\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b", text)  # day-first (Kenya)
    if m:
        d, mo, y = map(int, m.groups())
        try:
            return date(y, mo, d).isoformat()
        except ValueError:
            return None
    m = re.search(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b", text)
    if m and m.group(2).lower() in MONTHS:
        try:
            return date(int(m.group(3)), MONTHS[m.group(2).lower()], int(m.group(1))).isoformat()
        except ValueError:
            return None
    return None


def _parse_date(text: str, today: date) -> str | None:
    t = text.lower()
    if re.search(r"day after tomorrow|keshokutwa", t):
        return (today + timedelta(days=2)).isoformat()
    if re.search(r"\btomorrow\b|\bkesho\b", t):
        return (today + timedelta(days=1)).isoformat()
    if re.search(r"\btoday\b|\bleo\b", t):
        return today.isoformat()
    for name, wd in WEEKDAYS.items():
        if re.search(rf"\b{name}\b", t):
            delta = (wd - today.weekday()) % 7 or 7
            if re.search(r"next week|wiki ijayo", t):
                delta += 7 if delta <= 7 - today.weekday() - 1 else 0
            return (today + timedelta(days=delta)).isoformat()
    m = re.search(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3,9})\b(?!\s+\d{4})", t)
    if m and m.group(2) in MONTHS:
        d, mo = int(m.group(1)), MONTHS[m.group(2)]
        for y in (today.year, today.year + 1):
            try:
                cand = date(y, mo, d)
            except ValueError:
                continue
            if cand >= today:
                return cand.isoformat()
    if re.search(r"next week|wiki ijayo", t):
        return (today + timedelta(days=7)).isoformat()
    return None


def _parse_time(text: str) -> str | None:
    t = text.lower()
    m = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", t)
    if m:
        h = int(m.group(1)) % 12 + (12 if m.group(3) == "pm" else 0)
        return f"{h:02d}:{int(m.group(2) or 0):02d}"
    if re.search(r"morning|asubuhi", t):
        return "morning"
    if re.search(r"afternoon|mchana|alasiri", t):
        return "afternoon"
    if re.search(r"evening|jioni", t):
        return "evening"
    return None


def _parse_name(text: str) -> str | None:
    m = re.search(r"(?:i am|i'm|my name is|this is|naitwa|jina langu ni|mimi ni|jina ni)\s+"
                  r"([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+){0,2})", text, re.I)
    if m:
        cand = re.sub(r"\s+(and|na|from|kutoka|born|nilizaliwa)\b.*$", "", m.group(1), flags=re.I).strip()
        if cand and cand[0].isupper():
            return cand
    m = re.search(r"([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})[\s,.-]*(?:\+?254|0)[17]\d", text)  # "Linet Chebet 0733..."
    if m:
        return m.group(1)
    # "Amina Wanjiru, born 5 January 1980" / "Amina Wanjiru 05/01/1980"
    m = re.match(r"\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\s*[,;:-]?\s*(?:born|dob|d\.o\.b|nilizaliwa|\d)", text)
    return m.group(1) if m else None


def rule_extract_booking(text: str, today: date | None = None) -> dict:
    today = today or date.today()
    phone = PHONE_RE.search(text)
    clinic = next((c for pat, c in CLINIC_KEYWORDS if re.search(pat, text, re.I)), None)
    reason = None
    m = re.search(r"(?:because of|because|about|kwa sababu ya|sababu ni|nina)\s+(.+?)(?:[.,;!?]|$)", text, re.I)
    if m:
        reason = m.group(1).strip()[:120]
    if not reason:
        s = SYMPTOM_RE.search(text)
        reason = (s.group(0) if s else None) or (clinic.replace(" Clinic", " visit") if clinic else None)
    out = {
        "patient_name": _parse_name(text),
        "phone": re.sub(r"[\s-]", "", phone.group(0)) if phone else None,
        "dob": _parse_dob(text),
        "reason": reason,
        "clinic": clinic,
        "preferred_date": _parse_date(text, today),
        "preferred_time": _parse_time(text),
        "language": detect_language(text),
        "urgency": "urgent" if URGENT_RE.search(text) else "routine",
    }
    found = sum(1 for k in ("patient_name", "phone", "dob", "reason", "clinic", "preferred_date") if out[k])
    out["confidence"] = round(0.35 + 0.08 * found, 2)
    return out


# --------------------------------------------------------------------------- check-in replies
_BETTER = re.compile(r"\b(better|fine|good|great|improved|improving|well|recovered|nafuu|bora|nimepona|nimepata nafuu|sawa)\b", re.I)
_WORSE = re.compile(r"\b(worse|bad|worsening|pain|fever|vomit\w*|bleeding|swollen|not (getting )?better|mbaya|homa|maumivu|"
                    r"nimezidiwa|kuzidi|zaidi|siko sawa|sijisikii vizuri)\b", re.I)
_SAME = re.compile(r"\b(same|no change|unchanged|still|vilevile|bado|hakuna mabadiliko)\b", re.I)
_RETURNED = re.compile(r"(came back|returned to (the )?hospital|went back|readmit|nilirudi|nimerudi hospitali|nimerudishwa)", re.I)


def rule_classify_checkin(text: str) -> dict:
    t = text.strip()
    feeling, rating = None, None
    if re.fullmatch(r"[123]", t):  # reply to "1=Better 2=Same 3=Worse"
        feeling = {"1": "better", "2": "same", "3": "worse"}[t]
    else:
        # worse beats better when both appear ("better but fever returned") - safer for patients
        if _WORSE.search(t) or re.search(r"not (getting )?better", t, re.I):
            feeling = "worse"  # any reported symptom counts, even alongside "still"/"bado" - err on the side of a callback
        elif _SAME.search(t):
            feeling = "same"
        elif _BETTER.search(t):
            feeling = "better"
    m = re.search(r"\b([1-5])\s*(?:/\s*5|out of 5|stars?|nyota)\b", t, re.I)
    if m:
        rating = int(m.group(1))
    returned = bool(_RETURNED.search(t))
    return {
        "feeling": feeling, "rating": rating, "returned_to_hospital": returned or None,
        "needs_callback": feeling == "worse" or returned, "language": detect_language(t),
        "sentiment": {"better": "positive", "same": "neutral", "worse": "negative"}.get(feeling or "", "neutral"),
    }
