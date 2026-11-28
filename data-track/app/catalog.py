"""Canonical lab test catalog + aliases ("same service, different names").

`resolve_test()` maps whatever a doctor, lab, patient or AI types - "FBC", "full blood count",
"cbc", "kipimo cha damu", even "complet blod count" - to one canonical code.
Exact alias match first, then fuzzy (RapidFuzz) with a score threshold.
"""
from __future__ import annotations

import re
import unicodedata

from rapidfuzz import fuzz, process
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import TestAlias, TestCatalog

CATALOG: list[dict] = [
    dict(code="CBC", name="Complete Blood Count", category="Haematology", loinc="58410-2",
         desk="Haematology bench", minutes=90,
         en=["cbc", "full blood count", "fbc", "complete blood count", "blood count", "hemogram",
             "haemogram", "full haemogram", "fhg", "blood picture", "hb wbc platelets"],
         sw=["kipimo cha damu", "hesabu ya damu"],
         why="Counts red cells, white cells and platelets. Checks for anaemia, infection and clotting problems."),
    dict(code="HBA1C", name="Glycated Haemoglobin (HbA1c)", category="Diabetes", loinc="4548-4",
         desk="Chemistry bench", minutes=120,
         en=["hba1c", "hb a1c", "a1c", "glycated haemoglobin", "glycosylated hemoglobin",
             "glycated hemoglobin", "3 month sugar", "hba 1c"],
         sw=["sukari ya miezi mitatu"],
         why="Shows your average blood sugar over the last 3 months."),
    dict(code="GLU", name="Blood Glucose (fasting / random)", category="Diabetes", loinc="2339-0",
         desk="Chemistry bench", minutes=45,
         en=["glucose", "blood glucose", "fbs", "rbs", "fasting blood sugar", "random blood sugar",
             "blood sugar", "sugar test", "fasting glucose", "random glucose", "bs"],
         sw=["sukari", "kipimo cha sukari"],
         why="Measures sugar in your blood right now."),
    dict(code="LIPID", name="Lipid Profile", category="Cardiology", loinc="57698-3",
         desk="Chemistry bench", minutes=180,
         en=["lipid profile", "lipids", "lipogram", "cholesterol", "cholesterol panel",
             "lipid panel", "fasting lipid profile", "flp", "total cholesterol"],
         sw=["kipimo cha mafuta mwilini", "kolesteroli"],
         why="Measures cholesterol and fats in your blood to assess heart risk."),
    dict(code="UE", name="Urea, Electrolytes & Creatinine (U&E)", category="Renal", loinc="24362-6",
         desk="Chemistry bench", minutes=150,
         en=["u&e", "u and e", "uecs", "u/e/c", "renal function tests", "rft", "kidney function",
             "kidney function test", "urea electrolytes creatinine", "creatinine", "renal profile", "ues"],
         sw=["kipimo cha figo"],
         why="Checks how well your kidneys are working."),
    dict(code="LFT", name="Liver Function Tests", category="Hepatology", loinc="24325-3",
         desk="Chemistry bench", minutes=150,
         en=["lft", "lfts", "liver function tests", "liver function test", "liver profile",
             "liver panel", "alt ast", "hepatic panel"],
         sw=["kipimo cha ini"],
         why="Checks how well your liver is working."),
    dict(code="TFT", name="Thyroid Function Tests", category="Endocrine", loinc="24348-5",
         desk="Immunoassay bench", minutes=240,
         en=["tft", "tfts", "thyroid function tests", "thyroid profile", "tsh", "thyroid panel",
             "tsh ft4"],
         sw=["kipimo cha tezi"],
         why="Checks your thyroid hormones."),
    dict(code="UA", name="Urinalysis", category="Urine", loinc="24357-6",
         desk="Urine lab", minutes=45,
         en=["urinalysis", "urine analysis", "urine dipstick", "ua", "urine r/e", "urine routine",
             "urine microscopy", "urine test", "urine re"],
         sw=["kipimo cha mkojo", "mkojo"],
         why="Looks for infection, sugar or protein in your urine."),
    dict(code="MP", name="Malaria Test (blood slide / RDT)", category="Parasitology", loinc="32700-7",
         desk="Parasitology bench", minutes=30,
         en=["malaria", "mps", "bs for mps", "malaria slide", "blood slide", "malaria rdt",
             "malaria parasite", "mrdt", "malaria test", "bs for mp"],
         sw=["kipimo cha malaria"],
         why="Checks your blood for malaria parasites."),
    dict(code="HIV", name="HIV Test", category="Serology", loinc="75622-1",
         desk="Counselling & testing room", minutes=30,
         en=["hiv", "hiv test", "hiv rapid test", "hiv screening", "hiv 1/2", "vct", "hts"],
         sw=["kipimo cha ukimwi", "kipimo cha vvu"],
         why="Confidential test for HIV. Results are shared privately with you."),
    dict(code="PREG", name="Pregnancy Test (urine/serum)", category="Reproductive", loinc="2106-3",
         desk="Urine lab", minutes=30,
         en=["pregnancy test", "preg test", "upt", "hcg", "bhcg", "urine pregnancy test"],
         sw=["kipimo cha ujauzito"],
         why="Checks for pregnancy."),
    dict(code="PSA", name="Prostate Specific Antigen", category="Oncology", loinc="2857-1",
         desk="Immunoassay bench", minutes=240,
         en=["psa", "prostate specific antigen", "prostate test", "prostate screening"],
         sw=["kipimo cha tezi dume"],
         why="Screening blood test for prostate problems."),
    dict(code="CRP", name="C-Reactive Protein", category="Inflammation", loinc="1988-5",
         desk="Chemistry bench", minutes=90,
         en=["crp", "c reactive protein", "c-reactive protein", "inflammation marker"],
         sw=[], why="Detects inflammation or infection in the body."),
    dict(code="ESR", name="Erythrocyte Sedimentation Rate", category="Haematology", loinc="4537-7",
         desk="Haematology bench", minutes=90,
         en=["esr", "erythrocyte sedimentation rate", "sed rate", "sedimentation rate"],
         sw=[], why="General marker of inflammation."),
    dict(code="XRAY_CHEST", name="Chest X-ray", category="Imaging", loinc="36643-5",
         desk="Radiology reception", minutes=120,
         en=["chest xray", "chest x-ray", "cxr", "chest x ray"],
         sw=["x-ray ya kifua", "picha ya kifua"],
         why="Picture of your lungs and heart."),
    dict(code="STOOL", name="Stool Analysis", category="Parasitology", loinc="24330-3",
         desk="Parasitology bench", minutes=90,
         en=["stool", "stool analysis", "stool microscopy", "stool r/e", "stool test",
             "stool for ova and cyst"],
         sw=["kipimo cha kinyesi", "kinyesi"],
         why="Looks for infection or parasites in your stool."),
    dict(code="HBSAG", name="Hepatitis B Surface Antigen", category="Serology", loinc="5196-1",
         desk="Immunoassay bench", minutes=120,
         en=["hbsag", "hepatitis b", "hep b", "hepatitis b surface antigen", "hbv"],
         sw=["kipimo cha homa ya ini"], why="Checks for hepatitis B infection."),
    dict(code="GROUP", name="Blood Group & Rhesus", category="Haematology", loinc="882-1",
         desk="Blood bank", minutes=60,
         en=["blood group", "blood grouping", "abo rh", "group and rhesus", "bg and rh", "blood type"],
         sw=["kundi la damu"], why="Finds your blood type."),
]

GENERIC_EXPLANATION_SW = "Kipimo hiki kinasaidia daktari kujua hali yako ya afya."


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    text = text.lower().strip()
    text = re.sub(r"[^a-z0-9&/+ -]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def seed_catalog(db: Session) -> int:
    existing = {c.code for c in db.scalars(select(TestCatalog))}
    n = 0
    for c in CATALOG:
        if c["code"] in existing:
            continue
        db.add(TestCatalog(
            code=c["code"], name=c["name"], category=c["category"], loinc=c["loinc"],
            desk=c["desk"], expected_minutes=c["minutes"],
            patient_explanation=c["why"], patient_explanation_sw=GENERIC_EXPLANATION_SW,
        ))
        db.flush()
        seen: set[str] = set()
        for lang, names in (("en", c["en"] + [c["name"], c["code"]]), ("sw", c["sw"])):
            for a in names:
                k = normalize(a)
                if k and k not in seen:
                    seen.add(k)
                    db.add(TestAlias(alias_norm=k, test_code=c["code"], lang=lang))
        n += 1
    db.flush()
    return n


def resolve_test(db: Session, text: str, threshold: int = 80) -> tuple[TestCatalog | None, float, str]:
    """Return (test, confidence 0-1, method). method is exact | fuzzy | none."""
    q = normalize(text)
    if not q:
        return None, 0.0, "none"
    rows = db.execute(select(TestAlias.alias_norm, TestAlias.test_code)).all()
    by_alias = {a: code for a, code in rows}
    if q in by_alias:
        return db.get(TestCatalog, by_alias[q]), 1.0, "exact"
    match = process.extractOne(q, list(by_alias), scorer=fuzz.WRatio, score_cutoff=threshold)
    if match:
        alias, score, _ = match
        return db.get(TestCatalog, by_alias[alias]), round(score / 100, 2), "fuzzy"
    return None, 0.0, "none"
