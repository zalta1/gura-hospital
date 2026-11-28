"""Care Connect wellness check: questions (English + Swahili) and rule-based red flags.

Pure functions, no DB. Red flags are a triage signal for the DOCTOR only; they are never a
diagnosis and are never shown to the patient. Rules: docs/hackathon/care-contract.md
"""
from __future__ import annotations

from typing import Any

from app.ai_layer import rules

QUESTIONS: list[dict[str, Any]] = [
    {
        "id": "feeling",
        "text": "Compared to your last visit, how are you feeling?",
        "text_sw": "Ukilinganisha na ziara yako ya mwisho, unajisikiaje?",
        "type": "choice",
        "options": ["better", "same", "worse"],
    },
    {
        "id": "pain",
        "text": "How much pain do you have right now? (0 = none, 10 = worst)",
        "text_sw": "Una maumivu kiasi gani sasa hivi? (0 = hakuna, 10 = makali zaidi)",
        "type": "scale",
        "options": list(range(0, 11)),
    },
    {
        "id": "fever",
        "text": "Have you had a fever?",
        "text_sw": "Umekuwa na homa?",
        "type": "yesno",
        "options": ["yes", "no"],
    },
    {
        "id": "breathing",
        "text": "Are you having difficulty breathing?",
        "text_sw": "Je, unapata shida kupumua?",
        "type": "yesno",
        "options": ["yes", "no"],
    },
    {
        "id": "chest_pain",
        "text": "Do you have chest pain?",
        "text_sw": "Je, una maumivu ya kifua?",
        "type": "yesno",
        "options": ["yes", "no"],
    },
    {
        "id": "fainting",
        "text": "Have you fainted or felt confused?",
        "text_sw": "Je, umezimia au kuchanganyikiwa?",
        "type": "yesno",
        "options": ["yes", "no"],
    },
    {
        "id": "medicines",
        "text": "Are you taking your medicines as prescribed?",
        "text_sw": "Je, unatumia dawa zako kama ulivyoelekezwa?",
        "type": "yesno",
        "options": ["yes", "no"],
    },
    {
        "id": "notes",
        "text": "Anything else you want your doctor to know? (optional)",
        "text_sw": "Kuna jambo lingine ungependa daktari wako ajue? (si lazima)",
        "type": "text",
        "options": None,
    },
]

QUESTION_IDS = [q["id"] for q in QUESTIONS]

_SHORT_LABELS = {
    "feeling": "Feeling",
    "pain": "Pain",
    "fever": "Fever",
    "breathing": "Difficulty breathing",
    "chest_pain": "Chest pain",
    "fainting": "Fainting/confusion",
    "medicines": "Taking medicines as prescribed",
    "notes": "Notes",
}

NOTES_MAX = 1000

# rules.detect_emergency category -> human label for the doctor.
_EMERGENCY_LABELS = {
    "breathing": "difficulty breathing",
    "chest_pain": "chest pain",
    "unconscious": "fainting / unresponsive",
    "seizure": "seizure",
    "bleeding": "heavy bleeding",
    "stroke": "possible stroke signs",
    "self_harm": "self-harm",
    "poison_overdose": "poisoning / overdose",
    "airway_allergy": "airway swelling",
    "infant_danger": "infant danger sign",
    "pregnancy_danger": "pregnancy danger sign",
}

_SEVERITY_RANK = {"medium": 1, "high": 2}


def _yes(value: Any) -> bool | None:
    if isinstance(value, bool):
        return value
    if value is None:
        return None
    s = str(value).strip().lower()
    if s in ("yes", "y", "true", "1", "ndiyo", "ndio"):
        return True
    if s in ("no", "n", "false", "0", "hapana"):
        return False
    return None


def _pain(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        n = int(float(value))
    except (TypeError, ValueError):
        return None
    return max(0, min(10, n))


def normalize_answers(answers: dict[str, Any]) -> dict[str, Any]:
    """Keep only known question ids, coerced to canonical values ('yes'/'no', int pain, feeling word)."""
    out: dict[str, Any] = {}
    for qid in QUESTION_IDS:
        if qid not in answers:
            continue
        raw = answers[qid]
        if qid == "pain":
            p = _pain(raw)
            if p is not None:
                out[qid] = p
        elif qid == "notes":
            text = str(raw).strip()[:NOTES_MAX] if isinstance(raw, (str, int, float)) else ""
            if text:
                out[qid] = text
        elif qid == "feeling":
            s = str(raw).strip().lower() if raw is not None else ""
            if s in ("better", "same", "worse"):
                out[qid] = s
        else:
            y = _yes(raw)
            if y is not None:
                out[qid] = "yes" if y else "no"
    return out


def evaluate_red_flags(answers: dict[str, Any]) -> list[dict[str, str]]:
    """Return [{code, label, severity}] per the contract rules. Empty list = no flags."""
    a = normalize_answers(answers)
    flags: list[dict[str, str]] = []

    def add(code: str, label: str, severity: str) -> None:
        flags.append({"code": code, "label": label, "severity": severity})

    pain = a.get("pain")
    # HIGH
    if a.get("breathing") == "yes":
        add("breathing", "Reports difficulty breathing", "high")
    if a.get("chest_pain") == "yes":
        add("chest_pain", "Reports chest pain", "high")
    if a.get("fainting") == "yes":
        add("fainting", "Reports fainting or confusion", "high")
    if pain is not None and pain >= 8:
        add("pain_severe", f"Pain score {pain}/10", "high")
    # MEDIUM
    if a.get("fever") == "yes":
        add("fever", "Reports fever", "medium")
    if a.get("feeling") == "worse":
        add("feeling_worse", "Feeling worse than at last visit", "medium")
    if a.get("medicines") == "no":
        add("medicines_missed", "Not taking medicines as prescribed", "medium")
    if pain is not None and 6 <= pain <= 7:
        add("pain_moderate", f"Pain score {pain}/10", "medium")
    # Free-text notes (deterministic rules from app.ai_layer.rules)
    notes = a.get("notes")
    if notes:
        for cat in rules.detect_emergency(notes):
            add(f"emergency_{cat}", f"Free-text mentions: {_EMERGENCY_LABELS.get(cat, cat.replace('_', ' '))}", "high")
        c = rules.rule_classify_checkin(notes)
        if c.get("feeling") == "worse" or c.get("needs_callback"):
            add("checkin_worse", "Patient says they feel worse - nurse/doctor callback", "medium")
    return flags


def max_severity(flags: list[dict[str, Any]]) -> str | None:
    best = None
    for f in flags:
        sev = f.get("severity")
        if sev in _SEVERITY_RANK and (best is None or _SEVERITY_RANK[sev] > _SEVERITY_RANK[best]):
            best = sev
    return best


def severity_rank(severity: str | None) -> int:
    return _SEVERITY_RANK.get(severity or "", 0)


def summarize_answers(answers: dict[str, Any]) -> str:
    """Neutral one-line-per-answer summary for the kind=wellness chat message (no flags mentioned)."""
    a = normalize_answers(answers)
    lines = ["Wellness check:"]
    for qid in QUESTION_IDS:
        if qid in a:
            val = f"{a[qid]}/10" if qid == "pain" else a[qid]
            lines.append(f"- {_SHORT_LABELS[qid]}: {val}")
    if len(lines) == 1:
        lines.append("- (no answers)")
    return "\n".join(lines)


PATIENT_THANKS = "Thanks, your doctor will review your answers."
