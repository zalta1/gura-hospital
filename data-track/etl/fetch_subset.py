"""Step 1 - pull a cohort of Synthea patients from Hugging Face WITHOUT downloading 150 GB.

The upstream parquet files are ordered by patient and split into row groups, so we HTTP-range
read only the first few groups of each table and keep a contiguous cohort.

    python -I etl/fetch_subset.py --patients 2000 --out data/raw

Output (data/raw/*.parquet): patients, encounters, conditions, medications, allergies,
observations (laboratory + a few vitals). Only de-identification-safe columns are kept here
(no SSN / drivers licence / passport / street address / lat-lon).
"""
from __future__ import annotations

import argparse
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import fsspec
import pandas as pd
import pyarrow.parquet as pq

BASE = "https://huggingface.co/datasets/richardyoung/synthea-575k-patients/resolve/main/data/"
fs = fsspec.filesystem("https")

PATIENT_COLS = ["Id", "BIRTHDATE", "DEATHDATE", "FIRST", "LAST", "GENDER", "CITY", "COUNTY", "RACE"]
ENC_COLS = ["Id", "START", "STOP", "PATIENT", "ENCOUNTERCLASS", "CODE", "DESCRIPTION", "REASONDESCRIPTION"]
COND_COLS = ["START", "STOP", "PATIENT", "ENCOUNTER", "CODE", "DESCRIPTION"]
MED_COLS = ["START", "STOP", "PATIENT", "ENCOUNTER", "CODE", "DESCRIPTION", "REASONDESCRIPTION"]
ALLERGY_COLS = ["START", "STOP", "PATIENT", "ENCOUNTER", "CODE", "DESCRIPTION", "CATEGORY"]
OBS_COLS = ["DATE", "PATIENT", "ENCOUNTER", "CATEGORY", "CODE", "DESCRIPTION", "VALUE", "UNITS"]
# systolic, diastolic, BMI, weight, height - what a screening camp would capture
KEEP_VITAL_CODES = {"8480-6", "8462-4", "39156-5", "29463-7", "8302-2"}


def read_group(table: str, i: int, cols: list[str]) -> pd.DataFrame:
    with fs.open(BASE + f"{table}.parquet") as f:
        return pq.ParquetFile(f).read_row_group(i, columns=cols).to_pandas()


def num_groups(table: str) -> int:
    with fs.open(BASE + f"{table}.parquet") as f:
        return pq.ParquetFile(f).metadata.num_row_groups


def fetch_groups(table: str, cols: list[str], idx: list[int], workers: int = 6) -> pd.DataFrame:
    with ThreadPoolExecutor(workers) as ex:
        parts = list(ex.map(lambda i: read_group(table, i, cols), idx))
    return pd.concat(parts, ignore_index=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--patients", type=int, default=2000)
    ap.add_argument("--out", type=Path, default=Path("data/raw"))
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)

    # 1. patients: first row group (~100k) is plenty; drop deceased people.
    pts = read_group("patients", 0, PATIENT_COLS)
    pts = pts[pts.DEATHDATE.isna()]
    print(f"patients rg0 alive: {len(pts):,}", flush=True)

    # 2. encounters in patient order until we have enough distinct patients.
    enc_parts, seen, g = [], {}, 0
    while len(seen) < a.patients:
        df = read_group("encounters", g, ENC_COLS)
        enc_parts.append(df)
        for pid in df.PATIENT.unique():
            seen.setdefault(pid, len(seen))
        g += 1
        print(f"  encounters group {g}: {len(seen):,} patients", flush=True)
    alive = set(pts.Id)
    order = [p for p in seen if p in alive][: a.patients]
    cohort = set(order)
    rank = {p: i for i, p in enumerate(order)}
    print(f"cohort: {len(cohort):,}", flush=True)

    enc = pd.concat(enc_parts)
    enc = enc[enc.PATIENT.isin(cohort)]
    pts = pts[pts.Id.isin(cohort)]

    # 3. clinical tables - same ordering, so the first groups cover the cohort.
    def cover(table: str, cols: list[str], batch: int = 6, max_groups: int | None = None) -> pd.DataFrame:
        total = num_groups(table) if max_groups is None else max_groups
        out, g = [], 0
        while g < total:
            idx = list(range(g, min(g + batch, total)))
            df = fetch_groups(table, cols, idx, batch)
            out.append(df[df.PATIENT.isin(cohort)])
            g += batch
            # stop once a whole batch contains no cohort patients and we have passed them all
            last_ranks = [rank[p] for p in df.PATIENT.unique() if p in rank]
            print(f"  {table}: groups<{g} kept={sum(len(o) for o in out):,}", flush=True)
            if not last_ranks and out and sum(len(o) for o in out) > 0:
                break
        return pd.concat(out, ignore_index=True)

    cond = cover("conditions", COND_COLS)
    med = cover("medications", MED_COLS)
    alg = pd.concat([read_group("allergies", 0, ALLERGY_COLS)])
    alg = alg[alg.PATIENT.isin(cohort)]
    obs = cover("observations", OBS_COLS, batch=8)
    obs = obs[(obs.CATEGORY == "laboratory") | obs.CODE.isin(KEEP_VITAL_CODES)]

    for name, df in dict(patients=pts, encounters=enc, conditions=cond, medications=med,
                         allergies=alg, observations=obs).items():
        df.to_parquet(a.out / f"{name}.parquet", index=False)
        print(f"wrote {name}: {len(df):,} rows", flush=True)


if __name__ == "__main__":
    sys.exit(main())
