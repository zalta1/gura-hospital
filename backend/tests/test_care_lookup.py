"""GET /care/providers/lookup maps portal doctors onto Care Connect providers."""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from app.db.base import Base
from app.db.models import Organization, Provider, Role, User, UserRole
from app.db.session import SessionLocal, engine
from app.main import create_app

TAG = uuid.uuid4().hex[:6]


def setup_module() -> None:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        org = Organization(slug=f"lookup-{TAG}", name="Lookup Org")
        db.add(org)
        db.flush()
        user = User(
            organization_id=org.id,
            email=f"amara.velloso.{TAG}@gura.example",
            password_hash="x",
            full_name="Dr. Amara Velloso",
        )
        db.add(user)
        db.flush()
        db.add(UserRole(organization_id=org.id, user_id=user.id, role=Role.physician))
        db.add(
            Provider(
                organization_id=org.id,
                user_id=user.id,
                slug=f"amara-velloso-{TAG}",
                first_name="Amara",
                last_name=f"Velloso{TAG}",
                specialty="Cardiology",
                specialty_slug="cardiology",
            )
        )
        db.commit()
    finally:
        db.close()


def test_lookup_by_slug_email_and_name():
    client = TestClient(create_app())
    by_slug = client.get("/care/providers/lookup", params={"slug": f"amara-velloso-{TAG}"})
    assert by_slug.status_code == 200
    provider_id = by_slug.json()["provider_id"]
    assert by_slug.json()["slug"] == f"amara-velloso-{TAG}"

    # Portal demo emails use @gurahospital.demo; the local part still matches first.last
    # except our unique last name includes the tag, so use the exact local-part email.
    by_email = client.get(
        "/care/providers/lookup",
        params={"email": f"amara.velloso{TAG}@gurahospital.demo"},
    )
    assert by_email.status_code == 200
    assert by_email.json()["provider_id"] == provider_id

    by_name = client.get(
        "/care/providers/lookup",
        params={"name": f"Dr. Amara Velloso{TAG}, MD, FACC"},
    )
    assert by_name.status_code == 200
    assert by_name.json()["provider_id"] == provider_id


def test_lookup_unknown_is_404():
    client = TestClient(create_app())
    res = client.get("/care/providers/lookup", params={"slug": "no-such-doctor"})
    assert res.status_code == 404
