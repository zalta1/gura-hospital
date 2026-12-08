import httpx
from fastapi import APIRouter, Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_context
from app.api.schemas import DemoLoginRequest, LoginRequest, TokenResponse
from app.agents.context import SessionContext
from app.core.errors import AppError
from app.core.security import create_access_token, verify_password
from app.core.config import get_settings
from app.db.models import Organization, Patient, Provider, Role, User, UserRole
from app.db.session import get_db

router = APIRouter(prefix="/auth", tags=["auth"])
bearer = HTTPBearer(auto_error=False)


def _token_for(db: Session, user: User, role: Role) -> TokenResponse:
    patient_id = db.scalar(select(Patient.id).where(Patient.user_id == user.id))
    provider_id = db.scalar(select(Provider.id).where(Provider.user_id == user.id))
    token = create_access_token(
        {
            "sub": str(user.id),
            "org": str(user.organization_id),
            "role": role.value,
            "patient_id": str(patient_id) if patient_id else None,
            "provider_id": str(provider_id) if provider_id else None,
        }
    )
    return TokenResponse(
        access_token=token,
        role=role.value,
        user_id=user.id,
        organization_id=user.organization_id,
        patient_id=patient_id,
        provider_id=provider_id,
    )


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if not user or not verify_password(body.password, user.password_hash):
        raise AppError("Invalid email or password.", 401)
    role_row = db.scalar(select(UserRole).where(UserRole.user_id == user.id))
    role = role_row.role if role_row else Role.patient
    return _token_for(db, user, role)


@router.post("/supabase-exchange", response_model=TokenResponse)
def supabase_exchange(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> TokenResponse:
    """Exchange a Supabase session for a scoped review-API token after Supabase verifies it."""
    settings = get_settings()
    if not credentials or not settings.supabase_anon_key:
        raise AppError("Shared portal authentication is not configured.", 503)
    try:
        with httpx.Client(timeout=8) as client:
            response = client.get(
                f"{settings.supabase_url.rstrip('/')}/auth/v1/user",
                headers={"apikey": settings.supabase_anon_key, "Authorization": f"Bearer {credentials.credentials}"},
            )
        if response.status_code != 200:
            raise AppError("Your portal session is invalid or expired.", 401)
        identity = response.json()
        profile_response = client.get(
            f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
            params={"select": "role", "id": f"eq.{identity.get('id', '')}"},
            headers={"apikey": settings.supabase_anon_key, "Authorization": f"Bearer {credentials.credentials}"},
        )
        if profile_response.status_code != 200:
            raise AppError("Could not verify your staff portal role.", 403)
        profiles = profile_response.json()
        if not isinstance(profiles, list) or len(profiles) != 1 or profiles[0].get("role") != "staff":
            raise AppError("This account does not have staff portal access.", 403)
    except httpx.HTTPError as exc:
        raise AppError("Could not verify the shared portal session with Supabase.", 503) from exc

    email = str(identity.get("email", "")).lower().strip()
    if not email or not identity.get("id"):
        raise AppError("Supabase session did not include a verified identity.", 401)
    organization = db.scalar(select(Organization).where(Organization.slug == settings.default_organization_slug))
    user = (
        db.scalar(
            select(User).where(
                User.email == email,
                User.organization_id == organization.id,
                User.is_active.is_(True),
            )
        )
        if organization
        else None
    )
    role_row = (
        db.scalar(
            select(UserRole).where(
                UserRole.user_id == user.id,
                UserRole.organization_id == user.organization_id,
            )
        )
        if user
        else None
    )
    if not user or not role_row or role_row.role not in (Role.staff, Role.admin):
        raise AppError("This account does not have access to staff reviews.", 403)
    return _token_for(db, user, role_row.role)


@router.post("/demo-login", response_model=TokenResponse)
def demo_login(body: DemoLoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """Development helper — maps a persona to a seeded account. Strictly disabled outside local dev."""
    settings = get_settings()
    if not settings.allow_demo_login or settings.environment.lower() not in ("local", "dev", "development", "test"):
        raise AppError("Demo login is strictly disabled in this environment.", 403)

    emails = {
        "patient": "jordan.avery@patient.example",
        "physician": "amara.velloso@gura.example",
        "staff": "priya.nair@gura.example",
        "admin": "admin@gura.example",
    }
    user = db.scalar(select(User).where(User.email == emails[body.persona]))
    if not user:
        raise AppError("Seed data is missing. Run: python -m app.seed", 503)
    role = Role(body.persona if body.persona != "admin" else "admin")
    if body.persona == "staff":
        role = Role.staff
    return _token_for(db, user, role)


@router.get("/me")
def me(ctx: SessionContext = Depends(get_current_context)) -> dict:
    return {
        "user_id": str(ctx.user_id),
        "organization_id": str(ctx.organization_id),
        "role": ctx.role.value,
        "patient_id": str(ctx.patient_id) if ctx.patient_id else None,
        "provider_id": str(ctx.provider_id) if ctx.provider_id else None,
    }
