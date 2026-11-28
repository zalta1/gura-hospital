"""Step 2 - clean the raw Synthea cohort and load it into the database.

    python -I etl/load_subset.py --raw data/raw --reset

What "clean" means here (all deliberate, all documented in docs/DATA.md):
  * De-identify: drop SSN, driver's licence, passport, street address, lat/lon, income, etc.
  * Localise for a Nairobi hospital demo: Kenyan names / phone numbers / counties and an en|sw
    language preference. Synthea IDs are kept in `synthea_id` so every row stays traceable.
  * Strip Synthea's numeric name suffixes ("Jacinto644" -> name only), drop "(disorder)" tags.
  * Shift the whole timeline by ONE constant so the newest encounter is ~yesterday (birthdates
    shift by the same constant so ages stay correct). Relative ordering is untouched.
  * Build a compact conditions/medications/allergies summary per patient (feeds the AI/RAG).
  * Derive visits from real encounters and lab orders from real lab observations, mapped to our
    canonical test catalog (CBC/HbA1c/lipids/...). Historical orders are 'collected'; the last
    couple of days are left in-flight with realistic stage timestamps (see seed/demo.py for
    the hand-crafted stuck scenarios).
"""
from __future__ import annotations

import argparse
import hashlib
import random
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import pandas as pd  # noqa: E402
from sqlalchemy import delete  # noqa: E402

from app.catalog import CATALOG, normalize, seed_catalog  # noqa: E402
from app.db import SessionLocal, engine  # noqa: E402
from app.models import (  # noqa: E402
    Base, LabOrder, LabStatusHistory, Patient, TestCatalog, Visit,
)
from app.lab_state import STAGE_INFO, STATUSES  # noqa: E402

UTC = timezone.utc

# ---------------------------------------------------------------- name / place pools (localisation)
MALE = ["James", "John", "Peter", "Joseph", "David", "Samuel", "Daniel", "Paul", "Kevin", "Brian", "Dennis",
        "Moses", "Stephen", "George", "Patrick", "Evans", "Kennedy", "Collins", "Felix", "Isaac", "Hassan",
        "Ali", "Juma", "Omar", "Otieno", "Kiprono", "Wafula", "Mwangi", "Kamau", "Gurpreet", "Harjit", "Manpreet",
        "Jaswinder", "Amit", "Rajesh", "Baraka", "Tom", "Victor", "Eric", "Alex"]
FEMALE = ["Mary", "Grace", "Esther", "Faith", "Mercy", "Joyce", "Ruth", "Lucy", "Jane", "Susan", "Beatrice",
          "Caroline", "Sharon", "Janet", "Purity", "Eunice", "Rose", "Agnes", "Nancy", "Linet", "Fatuma",
          "Amina", "Zainab", "Halima", "Akinyi", "Wanjiru", "Njeri", "Chebet", "Nafula", "Wambui", "Amani",
          "Harpreet", "Simran", "Jasleen", "Priya", "Anita", "Neema", "Zawadi", "Imani", "Tabitha"]
SURNAMES = ["Kamau", "Wanjiku", "Mwangi", "Njoroge", "Kariuki", "Maina", "Kimani", "Otieno", "Odhiambo", "Ochieng",
            "Onyango", "Omondi", "Achieng", "Wafula", "Barasa", "Simiyu", "Mutua", "Kioko", "Musyoka", "Kiplagat",
            "Kipchoge", "Rotich", "Koech", "Cheruiyot", "Mohamed", "Hassan", "Abdi", "Juma", "Mwinyi", "Salim",
            "Singh", "Kaur", "Sandhu", "Gill", "Patel", "Shah", "Njuguna", "Gitau", "Mbugua", "Nyambura",
            "Wekesa", "Mutiso", "Karanja", "Muriuki", "Chege", "Waweru", "Okello", "Atieno"]
PLACES = [("Nairobi", "Nairobi", 46), ("Kiambu", "Kiambu", 10), ("Ruiru", "Kiambu", 6), ("Thika", "Kiambu", 5),
          ("Machakos", "Machakos", 5), ("Kitengela", "Kajiado", 6), ("Ngong", "Kajiado", 4), ("Nakuru", "Nakuru", 5),
          ("Mombasa", "Mombasa", 4), ("Kisumu", "Kisumu", 4), ("Eldoret", "Uasin Gishu", 3), ("Nyeri", "Nyeri", 2)]

CLINICS = {  # keyword in reason/condition -> (clinic, doctors)
    "diabet": ("Diabetes Clinic", ["Dr. Achieng Mwangi", "Dr. Faith Kiprop"]),
    "hypertens": ("Cardiology Clinic", ["Dr. Harjit Singh", "Dr. Moses Otieno"]),
    "heart": ("Cardiology Clinic", ["Dr. Harjit Singh", "Dr. Moses Otieno"]),
    "pregnan": ("Antenatal Clinic", ["Dr. Njeri Kamau", "Dr. Simran Kaur"]),
    "asthma": ("Chest Clinic", ["Dr. Salim Juma"]),
    "kidney": ("Renal Clinic", ["Dr. Priya Shah"]),
}
DEFAULT_CLINIC = ("General Outpatient", ["Dr. Peter Mutua", "Dr. Grace Wekesa", "Dr. Daniel Rotich"])

# lab description keyword (lowercase) -> catalog code. First match wins per observation.
LAB_RULES = [
    ("in urine", "UA"), ("of urine", "UA"), ("urine", "UA"), ("wbcs", "UA"), ("rbcs", "UA"),
    ("epithelial", "UA"), ("casts", "UA"), ("mucus", "UA"), ("bacteria", "UA"),
    ("hemoglobin a1c", "HBA1C"), ("hba1c", "HBA1C"),
    ("hemoglobin [mass/volume] in blood", "CBC"), ("leukocytes", "CBC"), ("erythrocytes", "CBC"),
    ("platelet", "CBC"), ("erythrocyte distribution", "CBC"), ("mcv", "CBC"), ("mch", "CBC"), ("hematocrit", "CBC"),
    ("cholesterol", "LIPID"), ("triglycerides", "LIPID"), ("low density lipoprotein", "LIPID"),
    ("urea nitrogen", "UE"), ("creatinine", "UE"), ("sodium", "UE"), ("potassium", "UE"), ("chloride", "UE"),
    ("glomerular filtration", "UE"), ("calcium", "UE"), ("carbon dioxide", "UE"),
    ("glucose", "GLU"),
    ("alanine aminotransferase", "LFT"), ("aspartate aminotransferase", "LFT"), ("bilirubin", "LFT"),
    ("albumin", "LFT"), ("globulin", "LFT"), ("protein [mass/volume] in serum", "LFT"), ("alkaline phosphatase", "LFT"),
    ("thyrotropin", "TFT"), ("thyroxine", "TFT"),
    ("prostate specific", "PSA"), ("hiv", "HIV"), ("hepatitis b surface", "HBSAG"),
    ("c reactive protein", "CRP"), ("sedimentation", "ESR"), ("chorionic gonadotropin", "PREG"),
]


def seeded(key: str) -> random.Random:
    return random.Random(int(hashlib.md5(key.encode()).hexdigest()[:12], 16))


def clean_name(s: str | None) -> str:
    return "".join(ch for ch in (s or "") if not ch.isdigit()).strip()


def clean_dx(s: str) -> str:
    for tag in (" (disorder)", " (finding)", " (situation)", " (procedure)", " (morphologic abnormality)"):
        s = s.replace(tag, "")
    return s.strip()


def kenyan_phone(rng: random.Random, used: set[str]) -> str:
    while True:
        prefix = rng.choice(["70", "71", "72", "79", "74", "75", "11", "10"])
        n = f"+254{prefix}{rng.randint(0, 9999999):07d}"
        if n not in used:
            used.add(n)
            return n


def pick_place(rng: random.Random) -> tuple[str, str]:
    c = rng.choices(PLACES, weights=[p[2] for p in PLACES])[0]
    return c[0], c[1]


def clinic_for(text: str, rng: random.Random) -> tuple[str, str]:
    t = (text or "").lower()
    for k, (clinic, docs) in CLINICS.items():
        if k in t:
            return clinic, rng.choice(docs)
    return DEFAULT_CLINIC[0], rng.choice(DEFAULT_CLINIC[1])


def to_utc(series: pd.Series) -> pd.Series:
    return pd.to_datetime(series, utc=True, errors="coerce")


# ---------------------------------------------------------------- order lifecycle simulation
def simulate_history(test_minutes: int, ordered_at: datetime, rng: random.Random, now: datetime,
                     target: str) -> list[tuple[str, datetime]]:
    """Plausible stage timestamps up to `target` (inclusive)."""
    t = ordered_at
    out = [("ordered", t)]
    gaps = {"sample_taken": (10, 40), "in_lab": (8, 35), "processing": (10, 45),
            "ready": (int(test_minutes * 0.6), int(test_minutes * 1.1)), "collected": (20, 600)}
    for s in STATUSES[1:]:
        lo, hi = gaps[s]
        t = t + timedelta(minutes=rng.randint(max(1, lo), max(2, hi)))
        out.append((s, t))
        if s == target:
            break
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", type=Path, default=ROOT / "data" / "raw")
    ap.add_argument("--reset", action="store_true", help="drop & recreate all tables first")
    ap.add_argument("--limit", type=int, default=None, help="cap patients (e.g. 1000)")
    a = ap.parse_args()

    if a.reset:
        Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    now = datetime.now(UTC).replace(microsecond=0)

    pts = pd.read_parquet(a.raw / "patients.parquet")
    enc = pd.read_parquet(a.raw / "encounters.parquet")
    cond = pd.read_parquet(a.raw / "conditions.parquet")
    med = pd.read_parquet(a.raw / "medications.parquet")
    alg = pd.read_parquet(a.raw / "allergies.parquet")
    obs = pd.read_parquet(a.raw / "observations.parquet")
    if a.limit:
        pts = pts.head(a.limit)
    keep = set(pts.Id)
    enc, cond, med, alg, obs = (d[d.PATIENT.isin(keep)] for d in (enc, cond, med, alg, obs))
    print(f"raw: {len(pts)} patients, {len(enc)} enc, {len(cond)} cond, {len(med)} med, {len(obs)} obs")

    enc = enc.assign(START=to_utc(enc.START), STOP=to_utc(enc.STOP))
    obs = obs.assign(DATE=to_utc(obs.DATE))
    # ---- one constant timeline shift: newest encounter -> ~1 day ago
    shift = (now - timedelta(days=1)) - enc.START.max()
    print(f"timeline shift: +{shift.days} days (~{shift.days / 365.25:.1f} years)")

    # ---- summaries
    def active(df: pd.DataFrame, n: int) -> dict[str, list[str]]:
        d = df[df.STOP.isna()].sort_values("START", ascending=False)
        return d.groupby("PATIENT").DESCRIPTION.apply(
            lambda s: list(dict.fromkeys(clean_dx(x) for x in s))[:n]).to_dict()

    cond_d = cond[cond.DESCRIPTION.str.contains(r"\(disorder\)", na=False)]
    conds = active(cond_d, 8)
    meds = active(med, 8)
    algs = active(alg, 6)

    # ---- patients
    db = SessionLocal()
    seed_catalog(db)
    used_phones: set[str] = set()
    by_synthea: dict[str, Patient] = {}
    for i, r in enumerate(pts.itertuples(index=False), start=1):
        rng = seeded(r.Id)
        male = r.GENDER == "M"
        first = rng.choice(MALE if male else FEMALE)
        last = rng.choice(SURNAMES)
        city, county = pick_place(rng)
        dob = (pd.Timestamp(r.BIRTHDATE) + shift).date()
        p = Patient(
            mrn=f"GH-{i:06d}", synthea_id=r.Id, first_name=first, last_name=last,
            full_name_norm=normalize(f"{first} {last}"), dob=dob, sex="male" if male else "female",
            phone=kenyan_phone(rng, used_phones), email=None,
            preferred_language="sw" if rng.random() < 0.3 else "en", city=city, county=county,
            conditions=conds.get(r.Id, []), medications=meds.get(r.Id, []), allergies=algs.get(r.Id, []),
        )
        db.add(p)
        by_synthea[r.Id] = p
    db.flush()
    print(f"patients: {len(by_synthea)}")

    # ---- visits (last 3 years after shift, <=8 per patient) -> also anchors for lab orders
    horizon = now - timedelta(days=3 * 365)
    visit_for_enc: dict[str, Visit] = {}
    n_visits = 0
    enc = enc.assign(START=enc.START + shift, STOP=enc.STOP + shift)
    for pid, grp in enc[enc.START >= horizon].sort_values("START", ascending=False).groupby("PATIENT"):
        p = by_synthea[pid]
        for e in grp.head(8).itertuples(index=False):
            rng = seeded(e.Id)
            cls = e.ENCOUNTERCLASS
            vtype = {"inpatient": "inpatient", "emergency": "emergency", "urgentcare": "emergency"}.get(cls, "outpatient")
            reason = clean_dx(e.REASONDESCRIPTION) if isinstance(e.REASONDESCRIPTION, str) else clean_dx(e.DESCRIPTION or "")
            clinic, doctor = clinic_for(reason + " " + " ".join(p.conditions or []), rng)
            if vtype == "emergency":
                clinic = "Emergency"
            v = Visit(patient_id=p.id, visit_type=vtype, reason=reason[:200] or None, clinic=clinic, doctor=doctor,
                      started_at=e.START.to_pydatetime(),
                      discharged_at=(e.STOP.to_pydatetime() if pd.notna(e.STOP) else None),
                      synthea_encounter_id=e.Id)
            db.add(v)
            visit_for_enc[e.Id] = v
            n_visits += 1
    db.flush()
    print(f"visits: {n_visits}")

    # ---- lab orders from real lab observations, one per (encounter, canonical test)
    lab = obs[obs.CATEGORY == "laboratory"].copy()
    desc = lab.DESCRIPTION.str.lower()
    lab["code"] = None
    for kw, code in reversed(LAB_RULES):  # reversed so earlier rules overwrite -> first match wins
        lab.loc[desc.str.contains(kw, regex=False, na=False), "code"] = code
    lab = lab[lab.code.notna()]
    lab["DATE"] = lab.DATE + shift
    orders = lab.groupby(["PATIENT", "ENCOUNTER", "code"], as_index=False).DATE.min()
    orders = orders[orders.ENCOUNTER.isin(visit_for_enc.keys())].sort_values("DATE")
    tests = {t.code: t for t in db.query(TestCatalog)}
    alias_pool: dict[str, list[str]] = {c["code"]: c["en"] for c in CATALOG}
    n_orders, n_open = 0, 0
    for o in orders.itertuples(index=False):
        rng = seeded(f"{o.ENCOUNTER}{o.code}")
        test = tests[o.code]
        ordered_at = o.DATE.to_pydatetime()
        v = visit_for_enc[o.ENCOUNTER]
        in_flight = now - ordered_at < timedelta(hours=30)
        if in_flight:  # leave it somewhere in the middle, consistent with elapsed time
            elapsed = (now - ordered_at).total_seconds() / 60
            frac = min(1.0, elapsed / (test.expected_minutes * 1.3))
            target = STATUSES[min(3, int(frac * 4))] if frac < 1 else rng.choice(["ready", "ready", "collected"])
            target = "sample_taken" if target == "ordered" and elapsed > 30 else target
        else:
            target = "collected"
        hist = simulate_history(test.expected_minutes, ordered_at, rng, now, target)
        hist = [(s, t) for s, t in hist if t <= now] or [("ordered", ordered_at)]
        status, status_at = hist[-1]
        order = LabOrder(
            order_no=f"LAB-{n_orders + 1:06d}", patient_id=by_synthea[o.PATIENT].id, visit_id=v.id,
            test_code=o.code, ordered_name=rng.choice(alias_pool[o.code]).upper() if rng.random() < .5
            else rng.choice(alias_pool[o.code]).title(),
            ordered_by=v.doctor, priority="urgent" if v.visit_type == "emergency" else "routine",
            status=status, status_updated_at=status_at, ordered_at=ordered_at,
            expected_ready_at=ordered_at + timedelta(minutes=test.expected_minutes),
            current_desk=STAGE_INFO[status][2],
            result_flag=rng.choices(["normal", "abnormal"], [.8, .2])[0] if status in ("ready", "collected") else None,
        )
        db.add(order)
        db.flush()
        prev = None
        staff = rng.choice(["nurse.wambui", "lab.tech.otieno", "lab.tech.kaur", "reception.mary"])
        for s, t in hist:
            db.add(LabStatusHistory(order_id=order.id, from_status=prev, to_status=s, changed_at=t,
                                    changed_by=staff if s != "ordered" else (v.doctor or "clinician"),
                                    desk=STAGE_INFO[s][2]))
            prev = s
        n_orders += 1
        n_open += status not in ("collected", "cancelled")
        if n_orders % 2000 == 0:
            db.commit()
    db.commit()
    print(f"lab orders: {n_orders} ({n_open} still open)")
    print("done")


if __name__ == "__main__":
    main()
