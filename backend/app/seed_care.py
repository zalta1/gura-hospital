"""SYNTHETIC Care Connect seed: 20 fictional patients, treating-doctor assignments, chat, wellness, alerts.

Names and scenarios are ported (data only) from xtensionlabs' data-track demo (branch brian-terer:
data-track/seed/demo.py + seed/sample_camp.csv, now at app/data/sample_camp.csv). No diagnoses.

Idempotent: `python -m app.seed_care` (after `python -m app.seed`; runs it if the org is missing).
"""

from __future__ import annotations

import csv
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.db.base import Base
from app.db.models import Organization, Patient, Provider, Role, User, UserRole
from app.db.models_care import CareAlert, CareAssignment, CareMessage, WellnessCheck
from app.db.session import SessionLocal, engine
from app.seed import seed as seed_base

NAIROBI_TZ = "Africa/Nairobi"
PHYSICIAN_PASSWORD = "gura-physician-demo"  # same demo password app.seed uses for physicians
SEED_ACTOR = "SYN care seed"
DATA_DIR = Path(__file__).resolve().parent / "data"
CAMP_CSV = DATA_DIR / "sample_camp.csv"

# Camp attendee (from sample_camp.csv) -> (provider slug, non-diagnostic visit reason, ward)
CAMP_PLAN = {
    "Grace Wanjiku": ("priya-santhanam", "Camp referral: blood sugar recheck", "Outpatient Clinic"),
    "Omar Hassan": ("amara-velloso", "Camp referral: blood pressure recheck", "Outpatient Clinic"),
    "Lucy Atieno": ("callum-whitfield", "Camp referral: blood pressure recheck", "Outpatient Clinic"),
    "Paul Kiprono": ("priya-santhanam", "Camp referral: blood sugar recheck", "Outpatient Clinic"),
    "Susan Njeri": ("yuki-tanabe", "Camp referral: routine review", "Outpatient Clinic"),
}

# (key, first, last, dob, provider slug, visit_reason, ward, days_ago, language)
CORE_PATIENTS = [
    ("amina", "Amina", "Wanjiru", date(1979, 2, 8), "amara-velloso", "Lab results review", "Ward 3A", 2, "en"),
    ("john_d", "John", "Kamau", date(1968, 3, 14), "priya-santhanam", "Blood sugar follow-up", "Outpatient Clinic", 6, "en"),
    ("john_h", "John", "Kamau", date(1981, 11, 2), "amara-velloso", "Blood pressure review", "Ward 3A", 3, "en"),
    ("john_x", "John", "Kamau", date(1994, 7, 29), "yuki-tanabe", "General check-up", "Outpatient Clinic", 9, "en"),
    ("baraka", "Baraka", "Otieno", date(1972, 5, 21), "desmond-okafor", "Liver test results review", "Ward 2B", 5, "en"),
    ("fatuma", "Fatuma", "Juma", date(1986, 9, 3), "callum-whitfield", "Fever follow-up visit", "Ward 1C", 1, "sw"),
    # Official same-ward pair: near-identical names, different visit reasons and doctors.
    ("mohammed", "Mohammed", "Ahmed", date(1965, 1, 17), "amara-velloso", "Blood pressure review", "Ward 4B", 4, "en"),
    ("mohamed", "Mohamed", "Ahmed", date(1990, 12, 5), "june-castellanos", "Post-op wound check", "Ward 4B", 4, "sw"),
    # Booking-request and walk-in people from data-track demo.py
    ("mary", "Mary", "Njeri", date(1975, 5, 12), "priya-santhanam", "Blood sugar follow-up", "Outpatient Clinic", 7, "en"),
    ("hassan", "Hassan", "Ali", date(1970, 8, 23), "nikolai-brandt", "Heart rhythm check", "Ward 3A", 8, "sw"),
    ("linet", "Linet", "Chebet", date(1996, 4, 30), "aveline-rousseau", "Antenatal visit", "Maternity Wing", 3, "en"),
    ("joyce", "Joyce", "Wambui", date(1993, 10, 9), "yuki-tanabe", "Child's fever follow-up", "Paediatric Clinic", 2, "en"),
    ("wycliffe", "Wycliffe", "Mwangi", date(1983, 6, 14), "june-castellanos", "Post-op wound check", "Ward 4B", 11, "en"),
    ("naomi", "Naomi", "Kiprop", date(1988, 2, 25), "reuben-ashford", "Headache follow-up", "Outpatient Clinic", 12, "sw"),
    ("ibrahim", "Ibrahim", "Maina", date(1959, 7, 7), "elias-thornbury", "Shoulder physiotherapy review", "Outpatient Clinic", 13, "en"),
]

CAMP_DAYS_AGO = 9  # data-track's Githurai camp was held 9 days ago

# Short chat threads keyed by visit-reason family; (sender, body). 2-4 per patient.
THREADS = {
    "bp": [
        ("doctor", "Hello {first}, this is Dr. {doc}. How have your blood pressure readings been at home?"),
        ("patient", "Mostly fine, doctor. Should I take my tablets in the morning or evening?"),
        ("doctor", "Morning is best, with water. Keep a note of your readings and bring it to your next visit."),
    ],
    "sugar": [
        ("patient", "Good morning doctor, can I still eat chapati while my sugar is being checked?"),
        ("doctor", "Hello {first}. Smaller portions are fine. We will go through your readings at the follow-up."),
        ("patient", "Asante, I will bring my glucometer book."),
    ],
    "wound": [
        ("doctor", "Hi {first}, Dr. {doc} here. How is the wound looking today?"),
        ("patient", "It is dry, a little itchy. When should the dressing be changed?"),
        ("doctor", "Every two days at the clinic. Please keep it dry and come in on Thursday."),
        ("patient", "Okay, I will come Thursday morning."),
    ],
    "results": [
        ("patient", "Hello doctor, are my test results ready? I was told to check back."),
        ("doctor", "Hello {first}. Yes, they are in. Let's go through them together at your review appointment."),
    ],
    "general": [
        ("doctor", "Hello {first}, this is Dr. {doc}. Just checking in after your visit. How are you feeling?"),
        ("patient", "Much better, thank you. Do I need to book another appointment?"),
        ("doctor", "Yes, please book a review in two weeks. Reply here if anything changes."),
    ],
    "sw": [
        ("doctor", "Habari {first}, ni Dr. {doc}. Unaendeleaje tangu ulipotoka hospitalini?"),
        ("patient", "Nimepata nafuu kidogo, asante daktari. Nitumie dawa mara ngapi kwa siku?"),
        ("doctor", "Mara mbili kwa siku, asubuhi na jioni, kama ulivyoelekezwa. Karibu tena wiki ijayo."),
    ],
}

# Past wellness checks (key -> answers). Flags follow the contract rules exactly.
WELLNESS = {
    "baraka": {"feeling": "better", "pain": 2, "fever": "no", "breathing": "no", "chest_pain": "no",
               "fainting": "no", "medicines": "yes"},
    "john_h": {"feeling": "same", "pain": 8, "fever": "no", "breathing": "no", "chest_pain": "yes",
               "fainting": "no", "medicines": "yes"},
    "fatuma": {"feeling": "worse", "pain": 4, "fever": "yes", "breathing": "no", "chest_pain": "no",
               "fainting": "no", "medicines": "yes"},
}


def _red_flags(a: dict) -> list[dict]:
    """Mirror of the contract's wellness rules (doctor-only alerting; not a diagnosis)."""
    flags: list[dict] = []
    yes = lambda k: str(a.get(k, "")).lower() in ("yes", "true", "1")  # noqa: E731
    pain = int(a.get("pain") or 0)
    if yes("breathing"):
        flags.append({"code": "breathing", "label": "Reports difficulty breathing", "severity": "high"})
    if yes("chest_pain"):
        flags.append({"code": "chest_pain", "label": "Reports chest pain", "severity": "high"})
    if yes("fainting"):
        flags.append({"code": "fainting", "label": "Reports fainting or confusion", "severity": "high"})
    if pain >= 8:
        flags.append({"code": "pain_high", "label": f"Pain score {pain}/10", "severity": "high"})
    elif pain >= 6:
        flags.append({"code": "pain_moderate", "label": f"Pain score {pain}/10", "severity": "medium"})
    if yes("fever"):
        flags.append({"code": "fever", "label": "Reports fever", "severity": "medium"})
    if a.get("feeling") == "worse":
        flags.append({"code": "feeling_worse", "label": "Feels worse since visit", "severity": "medium"})
    if str(a.get("medicines", "")).lower() == "no":
        flags.append({"code": "medicines_missed", "label": "Not taking medicines as prescribed", "severity": "medium"})
    return flags


def _wellness_summary(a: dict) -> str:
    return (
        f"Wellness check: feeling {a['feeling']}, pain {a['pain']}/10, fever {a['fever']}, "
        f"breathing difficulty {a['breathing']}, chest pain {a['chest_pain']}, fainting {a['fainting']}, "
        f"taking medicines {a['medicines']}."
    )


def _thread_key(reason: str, lang: str) -> str:
    r = reason.lower()
    if lang == "sw":
        return "sw"
    if "pressure" in r or "heart" in r:
        return "bp"
    if "sugar" in r:
        return "sugar"
    if "wound" in r:
        return "wound"
    if "result" in r:
        return "results"
    return "general"


def load_camp_attendees(path: Path = CAMP_CSV) -> list[dict]:
    """Rows from the ported data-track camp CSV that have a name (the blank row is skipped)."""
    with path.open(newline="", encoding="utf-8") as fh:
        return [r for r in csv.DictReader(fh) if (r.get("name") or "").strip()]


def build_patient_specs() -> list[dict]:
    specs = [
        dict(key=k, first=f, last=l, dob=d, slug=s, reason=r, ward=w, days_ago=n, lang=lang)
        for k, f, l, d, s, r, w, n, lang in CORE_PATIENTS
    ]
    for row in load_camp_attendees():
        name = row["name"].strip()
        if name not in CAMP_PLAN:
            continue
        first, last = name.split(" ", 1)
        slug, reason, ward = CAMP_PLAN[name]
        dob = date.fromisoformat(row["dob"]) if row.get("dob") else None
        specs.append(dict(key=f"camp_{first.lower()}", first=first, last=last, dob=dob, slug=slug, reason=reason,
                          ward=ward, days_ago=CAMP_DAYS_AGO, lang=row.get("language") or "en"))
    for i, s in enumerate(specs, start=1):
        s["mrn"] = f"GH-2{i:04d}"
        s["phone"] = f"+2547{i:02d}{(i * 7919) % 1000000:06d}"  # fictional
    return specs


def ensure_physician_user(db: Session, org: Organization, provider: Provider) -> User:
    """Give a Provider a physician login (same pattern/password as app.seed)."""
    if provider.user_id:
        user = db.get(User, provider.user_id)
        if user:
            return user
    email = f"{provider.first_name.lower()}.{provider.last_name.lower()}@gura.example"
    user = db.scalar(select(User).where(User.organization_id == org.id, User.email == email))
    if not user:
        user = User(organization_id=org.id, email=email, password_hash=hash_password(PHYSICIAN_PASSWORD),
                    full_name=f"Dr. {provider.first_name} {provider.last_name}")
        db.add(user)
        db.flush()
        db.add(UserRole(organization_id=org.id, user_id=user.id, role=Role.physician))
    provider.user_id = user.id
    db.flush()
    return user


def seed_care() -> dict[str, int]:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        org = db.scalar(select(Organization).where(Organization.slug == "gura-hospital"))
        if not org:
            db.close()
            seed_base()
            db = SessionLocal()
            org = db.scalar(select(Organization).where(Organization.slug == "gura-hospital"))
        providers = {p.slug: p for p in db.scalars(select(Provider).where(Provider.organization_id == org.id))}
        now = datetime.now(timezone.utc).replace(microsecond=0)
        created = {"patients": 0, "assignments": 0, "messages": 0, "wellness_checks": 0, "alerts": 0, "users": 0}

        for spec in build_patient_specs():
            provider = providers[spec["slug"]]
            had_user = provider.user_id is not None
            ensure_physician_user(db, org, provider)
            created["users"] += 0 if had_user else 1

            patient = db.scalar(select(Patient).where(Patient.organization_id == org.id, Patient.mrn == spec["mrn"]))
            if not patient:
                patient = Patient(organization_id=org.id, mrn=spec["mrn"], first_name=spec["first"],
                                  last_name=spec["last"], date_of_birth=spec["dob"], phone=spec["phone"],
                                  preferred_timezone=NAIROBI_TZ, ehr_external_id=f"SYN-{spec['mrn']}")
                db.add(patient)
                db.flush()
                created["patients"] += 1

            visit_at = now - timedelta(days=spec["days_ago"])
            if not db.scalar(select(CareAssignment).where(CareAssignment.patient_id == patient.id)):
                db.add(CareAssignment(organization_id=org.id, patient_id=patient.id, provider_id=provider.id,
                                      visit_reason=spec["reason"], visit_date=visit_at.date(), ward=spec["ward"],
                                      source="data-track"))
                created["assignments"] += 1

            has_msgs = db.scalar(select(func.count()).select_from(CareMessage)
                                 .where(CareMessage.patient_id == patient.id)) or 0
            if not has_msgs:
                thread = THREADS[_thread_key(spec["reason"], spec["lang"])]
                start = visit_at + timedelta(hours=20)
                for i, (sender, body) in enumerate(thread):
                    db.add(CareMessage(
                        organization_id=org.id, patient_id=patient.id, provider_id=provider.id, sender=sender,
                        kind="chat", status="sent",
                        body=body.format(first=spec["first"], doc=provider.last_name),
                        created_by=SEED_ACTOR, read_by_doctor=(sender == "doctor" or i < len(thread) - 1),
                        created_at=min(start + timedelta(hours=3 * i), now - timedelta(minutes=30 - i)),
                    ))
                    created["messages"] += 1

            answers = WELLNESS.get(spec["key"])
            has_check = db.scalar(select(WellnessCheck.id).where(WellnessCheck.patient_id == patient.id).limit(1))
            if answers and not has_check:
                flags = _red_flags(answers)
                checked_at = now - timedelta(hours=6)
                check = WellnessCheck(organization_id=org.id, patient_id=patient.id, provider_id=provider.id,
                                      answers=answers, red_flags=flags, created_at=checked_at)
                db.add(check)
                db.flush()
                db.add(CareMessage(organization_id=org.id, patient_id=patient.id, provider_id=provider.id,
                                   sender="patient", kind="wellness", status="sent", body=_wellness_summary(answers),
                                   created_by=SEED_ACTOR, created_at=checked_at))
                created["wellness_checks"] += 1
                created["messages"] += 1
                if flags:
                    severity = "high" if any(f["severity"] == "high" for f in flags) else "medium"
                    db.add(CareAlert(organization_id=org.id, patient_id=patient.id, provider_id=provider.id,
                                     wellness_check_id=check.id, severity=severity, reasons=flags, status="open",
                                     created_at=checked_at))
                    created["alerts"] += 1

        db.commit()
        print(f"Care Connect seed: {created}")
        return created
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    seed_care()
