"""Seed Gura Care Track B demo tables from app/data/trackb/*.json (fictional data). Idempotent.

    python -m app.seed_trackb          # seed if empty
    python -m app.seed_trackb --reset  # wipe + re-seed Track B tables only
"""
from __future__ import annotations

import sys

from app.db.session import SessionLocal
from app.services.trackb import seed


def seed_trackb(reset: bool = False) -> bool:
    with SessionLocal() as db:
        created = seed(db, reset=reset)
        db.commit()
    return created


if __name__ == "__main__":
    did = seed_trackb(reset="--reset" in sys.argv)
    print("Track B demo data seeded." if did else "Track B demo data already present; nothing to do.")
