"""Step 4 - export a RAG corpus for the AI layer (JSONL, one chunk per line).

    python -I etl/export_rag_corpus.py --out data/rag/corpus.jsonl

Chunk kinds:
  test_glossary  - every canonical lab test with ALL aliases (EN + Kiswahili) and a plain-language
                   explanation -> lets the model resolve "FBC" / "full blood count" / typos.
  patient_summary - one compact, de-identified-by-construction record per patient (conditions,
                   meds, allergies, last visits, open labs). Metadata carries patient_id so the
                   AI layer can filter retrieval to ONE patient (never retrieve across patients).
  hospital_kb    - the existing /knowledge-base markdown, split by heading.

Each line: {"id", "kind", "text", "metadata": {...}}. Embed `text`; keep `metadata` for filters.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.orm import joinedload  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.models import LabOrder, Patient, TestAlias, TestCatalog, Visit  # noqa: E402

KB = ROOT.parent / "knowledge-base"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=ROOT / "data" / "rag" / "corpus.jsonl")
    a = ap.parse_args()
    a.out.parent.mkdir(parents=True, exist_ok=True)
    n = {"test_glossary": 0, "patient_summary": 0, "hospital_kb": 0}
    with SessionLocal() as db, a.out.open("w", encoding="utf8") as f:
        def emit(id_: str, kind: str, text: str, meta: dict) -> None:
            f.write(json.dumps({"id": id_, "kind": kind, "text": text, "metadata": meta}, ensure_ascii=False) + "\n")
            n[kind] += 1

        aliases: dict[str, list[str]] = {}
        for al in db.scalars(select(TestAlias)):
            aliases.setdefault(al.test_code, []).append(al.alias_norm)
        for t in db.scalars(select(TestCatalog)):
            emit(f"test:{t.code}", "test_glossary",
                 f"{t.name} ({t.code}). Also called: {', '.join(sorted(set(aliases.get(t.code, []))))}. "
                 f"{t.patient_explanation} Usual turnaround about {t.expected_minutes} minutes. Collect/ask at: {t.desk}.",
                 {"code": t.code, "category": t.category, "loinc": t.loinc})

        visits: dict[str, list[Visit]] = {}
        for v in db.scalars(select(Visit).order_by(Visit.started_at.desc())):
            visits.setdefault(v.patient_id, [])
            if len(visits[v.patient_id]) < 5:
                visits[v.patient_id].append(v)
        open_labs: dict[str, list[LabOrder]] = {}
        for o in db.scalars(select(LabOrder).options(joinedload(LabOrder.test))
                            .where(LabOrder.status.notin_(["collected", "cancelled"]))):
            open_labs.setdefault(o.patient_id, []).append(o)

        for p in db.scalars(select(Patient)):
            vs = "; ".join(f"{v.started_at.date()} {v.visit_type} - {v.reason or 'n/a'} ({v.clinic})" for v in visits.get(p.id, []))
            labs = "; ".join(f"{o.test.name}: {o.status}" for o in open_labs.get(p.id, []))
            text = (
                f"Patient {p.first_name} {p.last_name}, hospital ID {p.mrn}, born {p.dob}, {p.sex}, prefers "
                f"{'Kiswahili' if p.preferred_language == 'sw' else 'English'}. "
                f"Conditions: {', '.join(p.conditions or []) or 'none recorded'}. "
                f"Medications: {', '.join(p.medications or []) or 'none recorded'}. "
                f"Allergies: {', '.join(p.allergies or []) or 'none recorded'}. "
                f"Recent visits: {vs or 'none'}. Open lab orders: {labs or 'none'}."
            )
            emit(f"patient:{p.id}", "patient_summary", text,
                 {"patient_id": p.id, "mrn": p.mrn, "dob": p.dob.isoformat()})

        if KB.exists():
            for md in sorted(KB.rglob("*.md")):
                body = md.read_text(encoding="utf8")
                for i, part in enumerate(re.split(r"\n(?=#{1,3} )", body)):
                    part = part.strip()
                    if len(part) > 40:
                        emit(f"kb:{md.relative_to(KB).as_posix()}#{i}", "hospital_kb", part,
                             {"source": md.relative_to(KB).as_posix()})
    print(f"wrote {a.out}: {n}")


if __name__ == "__main__":
    main()
