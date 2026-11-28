# Ported from xtensionlabs data-track/app/catalog.py (branch brian-terer, 3537ce9) as plain data.
"""Lab test aliases ("same service, different names"): FBC = CBC = full blood count = kipimo cha damu.

The main backend has no test catalog table (LabOrder just stores test_code/test_name), so the alias
table lives here as data. Codes match the seeded LabOrder.test_code values (CBC, MRDT, LIPID, HBA1C).
Exact alias match first, then stdlib difflib fuzzy match (no rapidfuzz dependency).
Explanations say what a test is FOR - never what a result means.
"""
from __future__ import annotations

import difflib
import re
import unicodedata

CATALOG: list[dict] = [
    dict(code="CBC", name="Complete Blood Count", category="Haematology", desk="Haematology bench", minutes=90,
         en=["cbc", "full blood count", "fbc", "complete blood count", "blood count", "hemogram", "haemogram",
             "full haemogram", "fhg", "blood picture"],
         sw=["kipimo cha damu", "hesabu ya damu"],
         why="Counts the red cells, white cells and platelets in your blood."),
    dict(code="HBA1C", name="Glycated Haemoglobin (HbA1c)", category="Diabetes", desk="Chemistry bench", minutes=120,
         en=["hba1c", "hb a1c", "a1c", "glycated haemoglobin", "glycosylated hemoglobin", "glycated hemoglobin",
             "3 month sugar", "hba 1c"],
         sw=["sukari ya miezi mitatu"],
         why="Shows your average blood sugar over the last 3 months."),
    dict(code="GLU", name="Blood Glucose (fasting / random)", category="Diabetes", desk="Chemistry bench", minutes=45,
         en=["glucose", "blood glucose", "fbs", "rbs", "fasting blood sugar", "random blood sugar", "blood sugar",
             "sugar test", "fasting glucose", "random glucose"],
         sw=["sukari", "kipimo cha sukari"],
         why="Measures the sugar in your blood right now."),
    dict(code="LIPID", name="Lipid Profile", category="Cardiology", desk="Chemistry bench", minutes=180,
         en=["lipid profile", "lipids", "lipogram", "cholesterol", "cholesterol panel", "lipid panel",
             "fasting lipid profile", "flp", "total cholesterol"],
         sw=["kipimo cha mafuta mwilini", "kolesteroli"],
         why="Measures cholesterol and other fats in your blood."),
    dict(code="UE", name="Urea, Electrolytes & Creatinine (U&E)", category="Renal", desk="Chemistry bench", minutes=150,
         en=["u&e", "u and e", "uecs", "u/e/c", "renal function tests", "rft", "kidney function",
             "kidney function test", "urea electrolytes creatinine", "creatinine", "renal profile"],
         sw=["kipimo cha figo"],
         why="Checks how well your kidneys are working."),
    dict(code="LFT", name="Liver Function Tests", category="Hepatology", desk="Chemistry bench", minutes=150,
         en=["lft", "lfts", "liver function tests", "liver function test", "liver profile", "liver panel",
             "hepatic panel"],
         sw=["kipimo cha ini"],
         why="Checks how well your liver is working."),
    dict(code="TFT", name="Thyroid Function Tests", category="Endocrine", desk="Immunoassay bench", minutes=240,
         en=["tft", "tfts", "thyroid function tests", "thyroid profile", "tsh", "thyroid panel"],
         sw=["kipimo cha tezi"],
         why="Checks your thyroid hormones."),
    dict(code="UA", name="Urinalysis", category="Urine", desk="Urine lab", minutes=45,
         en=["urinalysis", "urine analysis", "urine dipstick", "urine r/e", "urine routine", "urine microscopy",
             "urine test"],
         sw=["kipimo cha mkojo", "mkojo"],
         why="A routine check of a urine sample."),
    dict(code="MRDT", name="Malaria Test (blood slide / RDT)", category="Parasitology", desk="Parasitology bench",
         minutes=30,
         en=["malaria", "mps", "bs for mps", "malaria slide", "blood slide", "malaria rdt", "malaria parasite",
             "mrdt", "malaria test", "bs for mp"],
         sw=["kipimo cha malaria"],
         why="Checks a blood sample for malaria parasites."),
    dict(code="PREG", name="Pregnancy Test (urine/serum)", category="Reproductive", desk="Urine lab", minutes=30,
         en=["pregnancy test", "preg test", "upt", "hcg", "bhcg", "urine pregnancy test"],
         sw=["kipimo cha ujauzito"],
         why="Checks for pregnancy."),
    dict(code="CRP", name="C-Reactive Protein", category="Inflammation", desk="Chemistry bench", minutes=90,
         en=["crp", "c reactive protein", "c-reactive protein", "inflammation marker"], sw=[],
         why="A general blood marker of inflammation."),
    dict(code="ESR", name="Erythrocyte Sedimentation Rate", category="Haematology", desk="Haematology bench",
         minutes=90, en=["esr", "erythrocyte sedimentation rate", "sed rate", "sedimentation rate"], sw=[],
         why="A general blood marker of inflammation."),
    dict(code="XRAY_CHEST", name="Chest X-ray", category="Imaging", desk="Radiology reception", minutes=120,
         en=["chest xray", "chest x-ray", "cxr", "chest x ray"], sw=["x-ray ya kifua", "picha ya kifua"],
         why="A picture of your lungs and heart."),
    dict(code="STOOL", name="Stool Analysis", category="Parasitology", desk="Parasitology bench", minutes=90,
         en=["stool", "stool analysis", "stool microscopy", "stool r/e", "stool test", "stool for ova and cyst"],
         sw=["kipimo cha kinyesi", "kinyesi"],
         why="A routine check of a stool sample."),
    dict(code="GROUP", name="Blood Group & Rhesus", category="Haematology", desk="Blood bank", minutes=60,
         en=["blood group", "blood grouping", "abo rh", "group and rhesus", "bg and rh", "blood type"],
         sw=["kundi la damu"], why="Finds your blood type."),
]

GENERIC_EXPLANATION_SW = "Kipimo hiki kinasaidia daktari kujua hali yako ya afya. Daktari wako atakueleza matokeo."
RESULT_NOTE = {"en": "Your doctor will explain what your result means for you.",
               "sw": "Daktari wako atakueleza maana ya matokeo yako."}


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    text = re.sub(r"[^a-z0-9&/+ -]", " ", text.lower().strip())
    return re.sub(r"\s+", " ", text).strip()


def _build() -> tuple[dict[str, str], dict[str, dict]]:
    by_code = {c["code"]: c for c in CATALOG}
    aliases: dict[str, str] = {}
    for c in CATALOG:
        for a in c["en"] + c["sw"] + [c["name"], c["code"]]:
            k = normalize(a)
            if k:
                aliases.setdefault(k, c["code"])
    return aliases, by_code


ALIASES, BY_CODE = _build()


def resolve_test(text: str, threshold: float = 0.8) -> tuple[dict | None, float, str]:
    """Return (catalog entry, confidence 0-1, method exact|fuzzy|none)."""
    q = normalize(text)
    if not q:
        return None, 0.0, "none"
    if q in ALIASES:
        return BY_CODE[ALIASES[q]], 1.0, "exact"
    best = difflib.get_close_matches(q, list(ALIASES), n=1, cutoff=threshold)
    if best:
        score = difflib.SequenceMatcher(None, q, best[0]).ratio()
        return BY_CODE[ALIASES[best[0]]], round(score, 2), "fuzzy"
    return None, 0.0, "none"
