"""Care Connect seed: 20 fictional patients, assignments spread over doctors, logins, idempotency."""

from sqlalchemy import func, select

from app.db.models import Patient, Provider, User
from app.db.models_care import CareAlert, CareAssignment, CareMessage, WellnessCheck
from app.db.session import SessionLocal
from app.seed import seed
from app.seed_care import seed_care


def _counts(db):
    return {
        m.__name__: db.scalar(select(func.count()).select_from(m))
        for m in (CareAssignment, CareMessage, WellnessCheck, CareAlert)
    } | {"care_patients": db.scalar(select(func.count()).select_from(Patient).where(Patient.mrn.like("GH-2%")))}


def test_care_seed_shape_and_idempotent():
    seed()
    seed_care()
    with SessionLocal() as db:
        first = _counts(db)
        assert first["care_patients"] == 20
        # Other care tests share this DB, so only look at the seeded (GH-2xxxx) patients' assignments.
        assignments = db.scalars(
            select(CareAssignment).join(Patient, Patient.id == CareAssignment.patient_id)
            .where(Patient.mrn.like("GH-2%"))
        ).all()
        assert len(assignments) == 20
        by_provider: dict = {}
        for a in assignments:
            by_provider.setdefault(a.provider_id, 0)
            by_provider[a.provider_id] += 1
            assert a.visit_reason and a.ward and a.visit_date
        assert len(by_provider) >= 5
        providers = {p.id: p for p in db.scalars(select(Provider))}
        amara = next(p for p in providers.values() if p.slug == "amara-velloso")
        assert by_provider[amara.id] >= 4
        for pid in by_provider:
            prov = providers[pid]
            assert prov.user_id and db.get(User, prov.user_id) is not None

        pair = db.scalars(select(Patient).where(Patient.last_name == "Ahmed", Patient.mrn.like("GH-2%"))).all()
        firsts = {p.first_name for p in pair}
        assert {"Mohammed", "Mohamed"} <= firsts
        pair_asg = [a for a in assignments if a.patient_id in {p.id for p in pair}]
        assert len({a.ward for a in pair_asg}) == 1
        assert len({a.visit_reason for a in pair_asg}) == 2

        for p in db.scalars(select(Patient).where(Patient.mrn.like("GH-2%"))):
            assert p.preferred_timezone == "Africa/Nairobi" and p.phone.startswith("+2547")
            n = db.scalar(select(func.count()).select_from(CareMessage)
                          .where(CareMessage.patient_id == p.id, CareMessage.kind == "chat"))
            assert 2 <= n <= 4
        # >= because other care API tests may share this test DB and submit checks too.
        assert first["WellnessCheck"] >= 3
        alerts = db.scalars(select(CareAlert).where(CareAlert.status == "open")).all()
        assert {"high", "medium"} <= {a.severity for a in alerts}
        # Seeded flags use the same rules/codes as the live API (app.services.wellness).
        from app.services.wellness import evaluate_red_flags
        for chk in db.scalars(select(WellnessCheck)):
            assert chk.red_flags == evaluate_red_flags(chk.answers)

    created = seed_care()
    assert all(v == 0 for v in created.values()), created
    with SessionLocal() as db:
        assert _counts(db) == first
