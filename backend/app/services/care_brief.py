"""Care Connect clinician brief: one-page summary of a patient's record + same-name warning.

Ported idea of `patient_brief` from xtensionlabs' data-track/ai_layer/workflows.py (branch brian-terer), built on the
main backend's models. Rules mode is a deterministic template; live mode (ANTHROPIC_API_KEY set and GURA_AI_MODE != mock)
asks Claude for a short de-identified summary paragraph and falls back to the template on any error. Never a diagnosis.
"""
from __future__ import annotations

import difflib
import os
import re
import unicodedata
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models import LabOrder, Patient, Provider
from app.db.models_care import CareAlert, CareAssignment, CareMessage, WellnessCheck

FOOTER = "AI-drafted from the hospital record — verify before acting."
NAME_RATIO = 0.88
_MOHAMED = {"mohammed", "mohamed", "muhammad", "mohammad", "muhammed", "mohamad", "muhamed", "mohammod"}


def normalize_name(name: str) -> str:
    """lowercase, strip accents/punctuation, Mohammed/Muhammad/... -> mohamed, collapse doubled letters."""
    s = unicodedata.normalize("NFKD", name or "")
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    tokens = re.sub(r"[^a-z0-9]+", " ", s).split()
    tokens = ["mohamed" if t in _MOHAMED else t for t in tokens]
    return " ".join(re.sub(r"(.)\1+", r"\1", t) for t in tokens)


def names_match(a: str, b: str) -> bool:
    na, nb = normalize_name(a), normalize_name(b)
    if not na or not nb:
        return False
    return na == nb or difflib.SequenceMatcher(None, na, nb).ratio() >= NAME_RATIO


def _pname(p: Patient) -> str:
    return f"{p.first_name} {p.last_name}".strip()


def _dname(p: Provider | None) -> str:
    return f"Dr. {p.first_name} {p.last_name}".strip() if p else ""


def find_namesakes(db: Session, patient: Patient) -> list[dict]:
    """Other Care Connect patients in the same organisation whose name matches after normalisation."""
    rows = db.execute(
        select(Patient, CareAssignment, Provider)
        .join(CareAssignment, CareAssignment.patient_id == Patient.id)
        .outerjoin(Provider, Provider.id == CareAssignment.provider_id)
        .where(Patient.organization_id == patient.organization_id, Patient.id != patient.id)
    ).all()
    me = _pname(patient)
    out = []
    for p, a, prov in rows:
        if names_match(me, _pname(p)):
            out.append({"patient_id": p.id, "name": _pname(p), "mrn": p.mrn, "ward": a.ward, "doctor_name": _dname(prov)})
    out.sort(key=lambda r: (r["name"], r["mrn"] or ""))
    return out


def _facts(db: Session, patient: Patient, assignment: CareAssignment) -> list[str]:
    """Non-identifying record lines (safe to send to the LLM in live mode)."""
    lines = [f"Visit reason: {assignment.visit_reason}"
             + (f" (visit {assignment.visit_date.isoformat()})" if assignment.visit_date else "")]
    check = db.scalar(
        select(WellnessCheck).where(WellnessCheck.patient_id == patient.id).order_by(WellnessCheck.created_at.desc())
    )
    if check:
        flags = check.red_flags or []
        lines.append(
            f"Last wellness check: {check.created_at.date().isoformat()} - "
            + ("flags: " + ", ".join(f"{f.get('label')} ({f.get('severity')})" for f in flags) if flags else "no flags")
        )
    else:
        lines.append("Last wellness check: none")
    open_alerts = db.scalars(
        select(CareAlert).where(CareAlert.patient_id == patient.id, CareAlert.status == "open")
    ).all()
    if open_alerts:
        sev = "high" if any(a.severity == "high" for a in open_alerts) else "medium"
        lines.append(f"Open alerts: {len(open_alerts)} (highest: {sev})")
    else:
        lines.append("Open alerts: none")
    since = datetime.now(timezone.utc) - timedelta(days=7)
    total = db.scalar(
        select(func.count()).select_from(CareMessage).where(
            CareMessage.patient_id == patient.id, CareMessage.status == "sent")
    ) or 0
    recent = 0
    for (created,) in db.execute(
        select(CareMessage.created_at).where(
            CareMessage.patient_id == patient.id, CareMessage.status == "sent", CareMessage.sender == "patient")
    ).all():
        c = created if created.tzinfo else created.replace(tzinfo=timezone.utc)
        if c >= since:
            recent += 1
    lines.append(f"Messages: {total} in thread, {recent} from the patient in the last 7 days")
    labs = db.scalars(
        select(LabOrder).where(LabOrder.patient_id == patient.id).order_by(LabOrder.created_at.desc()).limit(5)
    ).all()
    lines.append("Labs: " + ("; ".join(
        f"{lab.test_name} - {getattr(lab.status, 'value', lab.status)}" for lab in labs) if labs else "none on record"))
    return lines


def _live_enabled() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY", "").strip()) and \
        os.environ.get("GURA_AI_MODE", "").strip().lower() != "mock"


_BRIEF_SYSTEM = (
    "You summarise a hospital follow-up record for the treating clinician in 2-3 short plain sentences. "
    "Use only the facts given. NEVER diagnose, name diseases, interpret results or suggest treatment. "
    'Reply with ONLY a JSON object: {"summary": "..."}'
)


def _live_summary(facts: list[str]) -> str | None:
    try:
        from app.services.ai import _claude_json  # shared httpx transport; returns None without a key

        data = _claude_json(_BRIEF_SYSTEM, "\n".join(facts), max_tokens=300)
        summary = (data or {}).get("summary")
        if isinstance(summary, str) and summary.strip():
            return summary.strip()[:800]
    except Exception:  # noqa: BLE001 - template fallback
        return None
    return None


def build_brief(db: Session, patient: Patient, assignment: CareAssignment) -> dict:
    prov = db.get(Provider, assignment.provider_id)
    namesakes = find_namesakes(db, patient)
    header = f"{_pname(patient)} - MRN {patient.mrn or 'n/a'}"
    if patient.date_of_birth:
        header += f" - DOB {patient.date_of_birth.isoformat()}"
    lines = [header]
    if namesakes:
        others = "; ".join(f"{n['name']} ({n['mrn'] or 'no MRN'}, {n['ward']}, {n['doctor_name']})" for n in namesakes)
        lines.append(
            f"WARNING: {len(namesakes)} other patient(s) have a similar name - confirm DOB/MRN before acting: {others}"
        )
    lines.append(f"Treating doctor: {_dname(prov) or 'unassigned'} - Ward: {assignment.ward}")
    facts = _facts(db, patient, assignment)
    mode = "rules"
    if _live_enabled():
        summary = _live_summary(facts)
        if summary:
            mode = "live"
            lines.append("Summary: " + summary)
    lines.extend(facts)
    lines.append(FOOTER)
    return {
        "mode": mode,
        "brief": "\n".join(lines),
        "namesakes": len(namesakes),
        "namesake_patients": namesakes,
        "generated_at": datetime.now(timezone.utc),
    }
