"""Patient lookup - "right patient, right record".

Hospital ID / phone are exact keys. Name search is fuzzy (typos, different spellings,
word order) and is always reported with disambiguators (DOB, location, last visit) so staff or
the AI can tell same-name patients apart instead of guessing.
"""
from __future__ import annotations

import re
from datetime import date

from rapidfuzz import fuzz
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .catalog import normalize
from .models import Patient, Visit


def normalize_phone(raw: str | None) -> str | None:
    """Kenyan-friendly E.164. 0712 345 678 / 712345678 / +254712345678 -> +254712345678."""
    if not raw:
        return None
    digits = re.sub(r"\D", "", raw)
    if digits.startswith("254") and len(digits) == 12:
        return "+" + digits
    if digits.startswith("0") and len(digits) == 10:
        return "+254" + digits[1:]
    if len(digits) == 9 and digits[0] in "71":
        return "+254" + digits
    return ("+" + digits) if digits else None


def search(
    db: Session,
    *,
    mrn: str | None = None,
    phone: str | None = None,
    name: str | None = None,
    dob: date | None = None,
    limit: int = 8,
    min_score: int = 70,
) -> list[dict]:
    """Return ranked candidates: [{patient, score, matched_on, same_name_count}]."""
    if mrn:
        p = db.scalar(select(Patient).where(func.upper(Patient.mrn) == mrn.strip().upper()))
        return [_hit(p, 100, ["mrn"])] if p else []

    results: dict[str, dict] = {}

    ph = normalize_phone(phone)
    if ph:
        for p in db.scalars(select(Patient).where(Patient.phone == ph)):
            results[p.id] = _hit(p, 80, ["phone"])

    if name:
        q = normalize(name)
        stmt = select(Patient)
        if dob:  # DOB narrows to a handful of rows, so fuzzy-match only those
            stmt = stmt.where(Patient.dob == dob)
        rows = db.scalars(stmt).all()
        for p in rows:
            s = max(
                fuzz.token_sort_ratio(q, p.full_name_norm),
                fuzz.WRatio(q, p.full_name_norm) - 5,
            )
            if s < min_score:
                continue
            matched = ["name"]
            if dob and p.dob == dob:
                s = min(100, s + 10)
                matched.append("dob")
            if p.id in results:  # phone + name agree -> very strong
                s = min(100, max(s, results[p.id]["score"]) + 10)
                matched = sorted(set(matched + results[p.id]["matched_on"]))
            results[p.id] = _hit(p, s, matched)
    elif dob:
        for p in db.scalars(select(Patient).where(Patient.dob == dob).limit(limit)):
            results.setdefault(p.id, _hit(p, 50, ["dob"]))

    ranked = sorted(results.values(), key=lambda r: -r["score"])[:limit]
    # Same-name detection across the *whole* registry, not just the returned page.
    for r in ranked:
        r["same_name_count"] = db.scalar(
            select(func.count()).select_from(Patient).where(Patient.full_name_norm == r["patient"].full_name_norm)
        )
    return ranked


def _hit(p: Patient, score: float, matched_on: list[str]) -> dict:
    return {"patient": p, "score": round(score, 1), "matched_on": matched_on, "same_name_count": 1}


def disambiguators(db: Session, p: Patient) -> dict:
    """Facts staff can read aloud to confirm identity."""
    last = db.scalar(select(Visit).where(Visit.patient_id == p.id).order_by(Visit.started_at.desc()).limit(1))
    return {
        "dob": p.dob.isoformat(),
        "sex": p.sex,
        "city": p.city,
        "phone_last4": p.phone[-4:] if p.phone else None,
        "last_visit": last.started_at.date().isoformat() if last else None,
        "last_visit_reason": last.reason if last else None,
        "top_conditions": (p.conditions or [])[:3],
    }


def confidence_band(results: list[dict]) -> str:
    """exact | probable | ambiguous | none - lets the UI/AI decide whether to ask for DOB."""
    if not results:
        return "none"
    top = results[0]
    if "mrn" in top["matched_on"]:
        return "exact"
    runner = results[1]["score"] if len(results) > 1 else 0
    if top["same_name_count"] > 1 and "dob" not in top["matched_on"]:
        return "ambiguous"
    if top["score"] >= 100 and top["same_name_count"] == 1:  # exact, unique full name
        return "probable"
    if top["score"] >= 90 and top["score"] - runner >= 8:
        return "exact" if {"name", "dob"} <= set(top["matched_on"]) else "probable"
    return "ambiguous"
