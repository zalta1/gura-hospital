import os
import tempfile
from datetime import date, timedelta

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.catalog import normalize  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import ClinicSlot, Patient, utcnow  # noqa: E402

H = {"X-Actor": "test:pytest"}


@pytest.fixture(autouse=True)
def _never_call_paid_api(monkeypatch):
    """A real ANTHROPIC_API_KEY may be present in .env; tests must not spend money or depend on the network.
    Tests that need the live code path patch `live_mode` and inject a fake LLM."""
    from ai_layer import config
    monkeypatch.setattr(config.settings, "ai_mode", "mock")


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        with SessionLocal() as db:
            for i, (f, l, dob, ph) in enumerate([
                ("John", "Kamau", date(1968, 3, 14), "+254700000001"),
                ("John", "Kamau", date(1994, 7, 29), "+254700000002"),
                ("Amina", "Wanjiru", date(1980, 1, 5), "+254700000003"),
            ], start=1):
                db.add(Patient(mrn=f"GH-T{i:05d}", first_name=f, last_name=l, full_name_norm=normalize(f"{f} {l}"),
                               dob=dob, sex="male", phone=ph, preferred_language="en"))
            base = utcnow() + timedelta(days=1)
            for k in range(4):
                db.add(ClinicSlot(clinic="General Outpatient", doctor="Dr. T",
                                  starts_at=base.replace(hour=6 + k, minute=0, second=0, microsecond=0)))
            db.commit()
        yield c
