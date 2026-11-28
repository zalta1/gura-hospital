"""Phone normalisation shared by labs, bookings, referrals and patient auth."""

from __future__ import annotations

import re

_E164 = re.compile(r"^\+[1-9]\d{7,14}$")
_KENYA = re.compile(r"^\+254[17]\d{8}$")


def normalize_phone(phone: str) -> str:
    """Strip spaces/dashes; convert Kenyan local `07..`/`01..` to `+2547..`/`+2541..`."""
    p = re.sub(r"[\s\-().]", "", phone or "")
    if p.startswith("00"):
        p = "+" + p[2:]
    if p.startswith("0") and len(p) == 10:
        return "+254" + p[1:]
    if p.startswith("254"):
        return "+" + p
    return p


def is_valid_phone(normalized: str) -> bool:
    """Kenyan mobile (+2547/+2541 + 8 digits) or any other E.164 number."""
    if normalized.startswith("+254"):
        return bool(_KENYA.match(normalized))
    return bool(_E164.match(normalized))


def validated_phone(phone: str) -> str:
    """Normalise and validate; raises ValueError (-> 422 inside Pydantic validators)."""
    p = normalize_phone(phone)
    if not is_valid_phone(p):
        raise ValueError("Phone must be a Kenyan number (07XX XXX XXX) or E.164 (+254...).")
    return p
