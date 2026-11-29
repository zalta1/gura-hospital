"""Gura Care Connect API: patient <-> treating doctor chat, wellness checks, doctor-only red-flag alerts.

Contract: docs/hackathon/care-contract.md. Fictional data only; nothing here produces a diagnosis.
"""
from __future__ import annotations

import re
import unicodedata

from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.agents.context import SessionContext
from app.api.deps import get_current_context
from app.api.schemas_care import (
    Alert,
    ApproveRequest,
    AssignmentOut,
    CareBrief,
    CareMe,
    DemoDoctor,
    ProviderLookup,
    DemoPatient,
    DoctorMessage,
    DoctorPatientDetail,
    DoctorPatientRow,
    DoctorRef,
    DoctorSessionRequest,
    DoctorSessionResponse,
    Message,
    MessageCreate,
    PatientRef,
    PatientSessionRequest,
    PatientSessionResponse,
    WellnessCheckOut,
    WellnessQuestion,
    WellnessSubmit,
    WellnessSubmitResponse,
)
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import create_access_token, hash_password
from app.db.models import Patient, Provider, Role, User, UserRole
from app.db.models_care import CareAlert, CareAssignment, CareMessage, WellnessCheck
from app.db.session import get_db
from app.ai_layer import rules
from app.services import ai, care_brief, wellness

router = APIRouter(prefix="/care", tags=["care"])

PHYSICIAN_DEMO_PASSWORD = "gura-physician-demo"  # same as the seeded physician in app/seed.py


# ---------------------------------------------------------------- helpers
def _now() -> datetime:
    return datetime.now(timezone.utc)


def _require_demo() -> None:
    settings = get_settings()
    if not settings.allow_demo_login or settings.environment.lower() not in ("local", "dev", "development", "test"):
        raise AppError("Demo access is strictly disabled in this environment.", 403)


def _patient_name(p: Patient) -> str:
    return f"{p.first_name} {p.last_name}".strip()


def _doctor_name(p: Provider) -> str:
    return f"Dr. {p.first_name} {p.last_name}".strip()


def _msg_out(m: CareMessage) -> Message:
    return Message(
        id=m.id, patient_id=m.patient_id, provider_id=m.provider_id, sender=m.sender, kind=m.kind,
        status=m.status, body=m.body, created_at=m.created_at, approved_by=m.approved_by,
    )


def _safety_flags(m: CareMessage) -> list[str]:
    """Emergency categories in a patient CHAT message (computed on read; never stored, never shown to patients).
    Wellness summaries are excluded: their labels ("Difficulty breathing: no") would false-match, and wellness
    answers already raise their own CareAlert."""
    if m.sender != "patient" or m.kind != "chat" or not m.body:
        return []
    return rules.detect_emergency(m.body)


def _doctor_msg_out(m: CareMessage) -> DoctorMessage:
    return DoctorMessage(**_msg_out(m).model_dump(), safety_flags=_safety_flags(m))


def _alert_out(a: CareAlert, patient: Patient | None) -> Alert:
    return Alert(
        id=a.id, patient_id=a.patient_id, patient_name=_patient_name(patient) if patient else "",
        severity=a.severity, reasons=a.reasons or [], status=a.status, created_at=a.created_at,
        wellness_check_id=a.wellness_check_id,
    )


def _actor_name(db: Session, ctx: SessionContext) -> str:
    user = db.get(User, ctx.user_id)
    if user:
        return user.full_name or user.email
    return f"{ctx.role.value}:{ctx.user_id}"


def _patient_assignment(db: Session, ctx: SessionContext) -> tuple[Patient, CareAssignment]:
    """Patient endpoints: patient token only, own data only."""
    if ctx.role != Role.patient or ctx.patient_id is None:
        raise AppError("Patient session required.", 403)
    patient = db.get(Patient, ctx.patient_id)
    if patient is None or patient.organization_id != ctx.organization_id:
        raise AppError("Patient not found.", 404)
    assignment = db.scalar(select(CareAssignment).where(CareAssignment.patient_id == patient.id))
    if assignment is None:
        raise AppError("No care team is assigned to this patient yet.", 404)
    return patient, assignment


def _require_doctor(ctx: SessionContext) -> None:
    if ctx.role == Role.physician:
        if ctx.provider_id is None:
            raise AppError("Physician session must be linked to a provider.", 403)
        return
    if ctx.role in (Role.staff, Role.admin):
        return
    raise AppError("Doctor or staff session required.", 403)


def _doctor_assignments_q(ctx: SessionContext):
    q = select(CareAssignment).where(CareAssignment.organization_id == ctx.organization_id)
    if ctx.role == Role.physician:
        q = q.where(CareAssignment.provider_id == ctx.provider_id)
    return q


def _doctor_patient(db: Session, ctx: SessionContext, patient_id: UUID) -> tuple[Patient, CareAssignment]:
    _require_doctor(ctx)
    assignment = db.scalar(_doctor_assignments_q(ctx).where(CareAssignment.patient_id == patient_id))
    patient = db.get(Patient, patient_id) if assignment else None
    if assignment is None or patient is None:
        # Same answer for "does not exist" and "not your patient": no enumeration.
        raise AppError("Patient not found.", 404)
    return patient, assignment


# ---------------------------------------------------------------- public demo
@router.get("/demo-patients", response_model=list[DemoPatient])
def demo_patients(db: Session = Depends(get_db)) -> list[DemoPatient]:
    _require_demo()
    rows = db.execute(
        select(CareAssignment, Patient, Provider)
        .join(Patient, Patient.id == CareAssignment.patient_id)
        .join(Provider, Provider.id == CareAssignment.provider_id)
        .order_by(Patient.last_name, Patient.first_name)
    ).all()
    return [
        DemoPatient(
            patient_id=p.id, name=_patient_name(p), mrn=p.mrn, doctor_name=_doctor_name(prov),
            doctor_specialty=prov.specialty, visit_reason=a.visit_reason, ward=a.ward,
        )
        for a, p, prov in rows
    ]


@router.get("/demo-doctors", response_model=list[DemoDoctor])
def demo_doctors(db: Session = Depends(get_db)) -> list[DemoDoctor]:
    _require_demo()
    counts = dict(
        db.execute(select(CareAssignment.provider_id, func.count()).group_by(CareAssignment.provider_id)).all()
    )
    alerts = dict(
        db.execute(
            select(CareAlert.provider_id, func.count())
            .where(CareAlert.status == "open")
            .group_by(CareAlert.provider_id)
        ).all()
    )
    providers = db.scalars(select(Provider).where(Provider.id.in_(list(counts)))).all() if counts else []
    out = [
        DemoDoctor(
            provider_id=p.id, name=_doctor_name(p), specialty=p.specialty,
            patient_count=counts.get(p.id, 0), open_alerts=alerts.get(p.id, 0),
        )
        for p in providers
    ]
    out.sort(key=lambda d: (-d.open_alerts, -d.patient_count, d.name))
    return out


def _norm_person_name(value: str) -> str:
    text = unicodedata.normalize("NFD", value)
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    text = re.sub(r"^(dr|doctor)\.?\s+", "", text, flags=re.I)
    text = text.split(",", 1)[0]
    text = re.sub(r"[^a-zA-Z\s.-]", " ", text).lower()
    return re.sub(r"\s+", " ", text).strip()


def _email_local(value: str) -> str:
    return value.strip().lower().split("@", 1)[0].replace(" ", "")


@router.get("/providers/lookup", response_model=ProviderLookup)
def lookup_provider(
    slug: str | None = None,
    email: str | None = None,
    name: str | None = None,
    db: Session = Depends(get_db),
) -> ProviderLookup:
    """Map a portal doctor (slug, email or name) to a Care Connect provider. Public directory fields only."""
    providers = list(db.scalars(select(Provider)).all())
    match = None
    if slug and slug.strip():
        needle = slug.strip().lower()
        match = next((p for p in providers if p.slug.lower() == needle), None)
    if match is None and email and email.strip():
        local = _email_local(email)
        full = email.strip().lower()
        for p in providers:
            expected = f"{p.first_name}.{p.last_name}".lower().replace(" ", "")
            user = db.get(User, p.user_id) if p.user_id else None
            if local == expected or (user and user.email.lower() == full):
                match = p
                break
    if match is None and name and name.strip():
        needle = _norm_person_name(name)
        if needle:
            match = next((p for p in providers if _norm_person_name(f"{p.first_name} {p.last_name}") == needle), None)
    if match is None:
        raise AppError("No matching Care Connect doctor.", 404)
    return ProviderLookup(provider_id=match.id, name=_doctor_name(match), slug=match.slug)



@router.post("/patient-session", response_model=PatientSessionResponse)
def patient_session(body: PatientSessionRequest, db: Session = Depends(get_db)) -> PatientSessionResponse:
    _require_demo()
    patient = db.get(Patient, body.patient_id)
    has_assignment = patient is not None and db.scalar(
        select(CareAssignment.id).where(CareAssignment.patient_id == patient.id)
    )
    if not has_assignment:
        raise AppError("Care Connect patient not found.", 404)
    token = create_access_token(
        {
            "sub": str(patient.user_id or patient.id),
            "org": str(patient.organization_id),
            "role": Role.patient.value,
            "patient_id": str(patient.id),
            "provider_id": None,
            "auth": "patient_token",
        }
    )
    return PatientSessionResponse(access_token=token, patient_id=patient.id)


@router.post("/doctor-session", response_model=DoctorSessionResponse)
def doctor_session(body: DoctorSessionRequest, db: Session = Depends(get_db)) -> DoctorSessionResponse:
    _require_demo()
    provider = db.get(Provider, body.provider_id)
    if provider is None:
        raise AppError("Doctor not found.", 404)
    user = db.get(User, provider.user_id) if provider.user_id else None
    if user is None:
        email = f"{provider.first_name.lower()}.{provider.last_name.lower()}@gura.example".replace(" ", "")
        user = db.scalar(select(User).where(User.organization_id == provider.organization_id, User.email == email))
        if user is None:
            user = User(
                organization_id=provider.organization_id, email=email,
                password_hash=hash_password(PHYSICIAN_DEMO_PASSWORD), full_name=_doctor_name(provider),
            )
            db.add(user)
            db.flush()
        provider.user_id = user.id
    if not db.scalar(select(UserRole.id).where(UserRole.user_id == user.id, UserRole.role == Role.physician)):
        db.add(UserRole(organization_id=provider.organization_id, user_id=user.id, role=Role.physician))
    db.commit()
    token = create_access_token(
        {
            "sub": str(user.id),
            "org": str(provider.organization_id),
            "role": Role.physician.value,
            "patient_id": None,
            "provider_id": str(provider.id),
        }
    )
    return DoctorSessionResponse(access_token=token, provider_id=provider.id, name=_doctor_name(provider))


# ---------------------------------------------------------------- patient
@router.get("/me", response_model=CareMe)
def care_me(ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)) -> CareMe:
    patient, a = _patient_assignment(db, ctx)
    prov = db.get(Provider, a.provider_id)
    return CareMe(
        patient=PatientRef(id=patient.id, name=_patient_name(patient), mrn=patient.mrn),
        doctor=DoctorRef(provider_id=prov.id, name=_doctor_name(prov), specialty=prov.specialty),
        visit_reason=a.visit_reason,
        ward=a.ward,
    )


@router.get("/me/messages", response_model=list[Message])
def my_messages(ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)) -> list[Message]:
    patient, _ = _patient_assignment(db, ctx)
    rows = db.scalars(
        select(CareMessage)
        .where(CareMessage.patient_id == patient.id, CareMessage.status == "sent")
        .order_by(CareMessage.created_at)
    ).all()
    return [_msg_out(m) for m in rows]


@router.post("/me/messages", response_model=Message)
def send_my_message(
    body: MessageCreate, ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)
) -> Message:
    patient, a = _patient_assignment(db, ctx)
    text = body.body.strip()
    if not text:
        raise AppError("Message cannot be empty.", 422)
    m = CareMessage(
        organization_id=patient.organization_id, patient_id=patient.id, provider_id=a.provider_id,
        sender="patient", kind="chat", status="sent", body=text, created_by=f"patient:{patient.id}",
    )
    db.add(m)
    db.commit()
    db.refresh(m)
    return _msg_out(m)


@router.get("/wellness/questions", response_model=list[WellnessQuestion])
def wellness_questions() -> list[WellnessQuestion]:
    return [WellnessQuestion(**q) for q in wellness.QUESTIONS]


@router.post("/me/wellness", response_model=WellnessSubmitResponse)
def submit_wellness(
    body: WellnessSubmit, ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)
) -> WellnessSubmitResponse:
    patient, a = _patient_assignment(db, ctx)
    answers = wellness.normalize_answers(body.answers or {})
    if not answers:
        raise AppError("Please answer at least one question.", 422)
    flags = wellness.evaluate_red_flags(answers)
    check = WellnessCheck(
        organization_id=patient.organization_id, patient_id=patient.id, provider_id=a.provider_id,
        answers=answers, red_flags=flags,
    )
    db.add(check)
    db.flush()
    db.add(
        CareMessage(
            organization_id=patient.organization_id, patient_id=patient.id, provider_id=a.provider_id,
            sender="patient", kind="wellness", status="sent", body=wellness.summarize_answers(answers),
            created_by=f"patient:{patient.id}",
        )
    )
    if flags:
        db.add(
            CareAlert(
                organization_id=patient.organization_id, patient_id=patient.id, provider_id=a.provider_id,
                wellness_check_id=check.id, severity=wellness.max_severity(flags), reasons=flags, status="open",
            )
        )
    db.commit()
    # Deliberately identical whether or not anything was flagged: alerts are for the doctor only.
    return WellnessSubmitResponse(check_id=check.id, message=wellness.PATIENT_THANKS)


# ---------------------------------------------------------------- doctor
@router.get("/doctor/patients", response_model=list[DoctorPatientRow])
def doctor_patients(
    ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)
) -> list[DoctorPatientRow]:
    _require_doctor(ctx)
    assignments = db.scalars(_doctor_assignments_q(ctx)).all()
    rows: list[DoctorPatientRow] = []
    for a in assignments:
        p = db.get(Patient, a.patient_id)
        if p is None:
            continue
        last = db.scalar(
            select(CareMessage)
            .where(CareMessage.patient_id == p.id, CareMessage.status == "sent")
            .order_by(CareMessage.created_at.desc())
            .limit(1)
        )
        unread = db.scalar(
            select(func.count()).select_from(CareMessage).where(
                CareMessage.patient_id == p.id, CareMessage.sender == "patient",
                CareMessage.status == "sent", CareMessage.read_by_doctor.is_(False),
            )
        ) or 0
        open_alerts = db.scalars(
            select(CareAlert).where(CareAlert.patient_id == p.id, CareAlert.status == "open")
        ).all()
        recent_patient = db.scalars(
            select(CareMessage)
            .where(CareMessage.patient_id == p.id, CareMessage.sender == "patient", CareMessage.status == "sent")
            .order_by(CareMessage.created_at.desc())
            .limit(10)
        ).all()
        chat_flag = any(_safety_flags(m) for m in recent_patient)
        sev = None
        for al in open_alerts:
            if wellness.severity_rank(al.severity) > wellness.severity_rank(sev):
                sev = al.severity
        rows.append(
            DoctorPatientRow(
                patient_id=p.id, name=_patient_name(p), mrn=p.mrn, visit_reason=a.visit_reason, ward=a.ward,
                last_message=last.body if last else None, last_message_at=last.created_at if last else None,
                unread=unread, open_alerts=len(open_alerts), max_severity=sev,
                chat_safety_flag=chat_flag,
            )
        )
    rows.sort(key=lambda r: r.last_message_at.timestamp() if r.last_message_at else 0.0, reverse=True)
    rows.sort(key=lambda r: (wellness.severity_rank(r.max_severity), r.open_alerts), reverse=True)
    return rows


@router.get("/doctor/patients/{patient_id}", response_model=DoctorPatientDetail)
def doctor_patient_detail(
    patient_id: UUID, ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)
) -> DoctorPatientDetail:
    patient, a = _doctor_patient(db, ctx, patient_id)
    prov = db.get(Provider, a.provider_id)
    messages = db.scalars(
        select(CareMessage).where(CareMessage.patient_id == patient.id).order_by(CareMessage.created_at)
    ).all()
    for m in messages:
        if m.sender == "patient" and not m.read_by_doctor:
            m.read_by_doctor = True
    checks = db.scalars(
        select(WellnessCheck).where(WellnessCheck.patient_id == patient.id).order_by(WellnessCheck.created_at.desc())
    ).all()
    alerts = db.scalars(
        select(CareAlert).where(CareAlert.patient_id == patient.id).order_by(CareAlert.created_at.desc())
    ).all()
    out = DoctorPatientDetail(
        patient=PatientRef(id=patient.id, name=_patient_name(patient), mrn=patient.mrn),
        assignment=AssignmentOut(
            provider_id=a.provider_id, doctor_name=_doctor_name(prov) if prov else "",
            visit_reason=a.visit_reason, visit_date=a.visit_date, ward=a.ward,
        ),
        messages=[_doctor_msg_out(m) for m in messages],
        wellness_checks=[
            WellnessCheckOut(id=c.id, answers=c.answers or {}, red_flags=c.red_flags or [], created_at=c.created_at)
            for c in checks
        ],
        alerts=[_alert_out(al, patient) for al in alerts],
    )
    db.commit()
    return out


@router.get("/doctor/patients/{patient_id}/brief", response_model=CareBrief)
def doctor_patient_brief(
    patient_id: UUID, ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)
) -> CareBrief:
    patient, a = _doctor_patient(db, ctx, patient_id)
    return CareBrief(**care_brief.build_brief(db, patient, a))


@router.post("/doctor/patients/{patient_id}/messages", response_model=Message)
def doctor_send_message(
    patient_id: UUID, body: MessageCreate,
    ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db),
) -> Message:
    patient, a = _doctor_patient(db, ctx, patient_id)
    text = body.body.strip()
    if not text:
        raise AppError("Message cannot be empty.", 422)
    m = CareMessage(
        organization_id=patient.organization_id, patient_id=patient.id, provider_id=a.provider_id,
        sender="doctor", kind="chat", status="sent", body=text, created_by=_actor_name(db, ctx),
    )
    db.add(m)
    db.commit()
    db.refresh(m)
    return _msg_out(m)


@router.post("/doctor/patients/{patient_id}/ai-draft", response_model=Message)
def doctor_ai_draft(
    patient_id: UUID, ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)
) -> Message:
    patient, a = _doctor_patient(db, ctx, patient_id)
    recent = db.scalars(
        select(CareMessage)
        .where(CareMessage.patient_id == patient.id, CareMessage.status == "sent")
        .order_by(CareMessage.created_at.desc())
        .limit(8)
    ).all()
    latest = db.scalar(
        select(WellnessCheck).where(WellnessCheck.patient_id == patient.id).order_by(WellnessCheck.created_at.desc())
    )
    open_alert = db.scalar(
        select(CareAlert.id).where(CareAlert.patient_id == patient.id, CareAlert.status == "open").limit(1)
    )
    # Emergency wording in the latest patient chat message also switches the draft to the urgent template
    # (no CareAlert is created from chat).
    latest_patient = next((m for m in recent if m.sender == "patient"), None)
    chat_flags = _safety_flags(latest_patient) if latest_patient else []
    text, source = ai.draft_doctor_reply(
        _patient_name(patient),
        [{"sender": m.sender, "body": m.body} for m in reversed(recent)],
        {"answers": latest.answers, "red_flags": latest.red_flags} if latest else None,
        open_red_flags=open_alert is not None or bool(chat_flags),
    )
    m = CareMessage(
        organization_id=patient.organization_id, patient_id=patient.id, provider_id=a.provider_id,
        sender="doctor", kind="ai_draft", status="draft", body=text, created_by=f"ai:{source}",
    )
    db.add(m)
    db.commit()
    db.refresh(m)
    return _msg_out(m)


def _doctor_draft(db: Session, ctx: SessionContext, message_id: UUID) -> CareMessage:
    _require_doctor(ctx)
    m = db.get(CareMessage, message_id)
    if m is None:
        raise AppError("Message not found.", 404)
    _doctor_patient(db, ctx, m.patient_id)  # 404 if not this doctor's patient
    if m.status != "draft":
        raise AppError("Only draft messages can be approved or rejected.", 409)
    return m


@router.post("/doctor/messages/{message_id}/approve", response_model=Message)
def approve_draft(
    message_id: UUID, body: ApproveRequest | None = None,
    ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db),
) -> Message:
    m = _doctor_draft(db, ctx, message_id)
    if body is not None and body.body is not None:
        text = body.body.strip()
        if not text:
            raise AppError("Message cannot be empty.", 422)
        m.body = text
    now = _now()
    m.status = "sent"
    m.approved_by = _actor_name(db, ctx)
    m.approved_at = now
    m.created_at = now  # appears in the thread at the moment it was actually sent
    db.commit()
    db.refresh(m)
    return _msg_out(m)


@router.post("/doctor/messages/{message_id}/reject", response_model=Message)
def reject_draft(
    message_id: UUID, ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)
) -> Message:
    m = _doctor_draft(db, ctx, message_id)
    m.status = "rejected"
    db.commit()
    db.refresh(m)
    return _msg_out(m)


@router.get("/doctor/alerts", response_model=list[Alert])
def doctor_alerts(
    status: str = Query("open", pattern="^(open|acknowledged|resolved|all)$"),
    ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db),
) -> list[Alert]:
    _require_doctor(ctx)
    q = select(CareAlert, Patient).join(Patient, Patient.id == CareAlert.patient_id).where(
        CareAlert.organization_id == ctx.organization_id
    )
    if ctx.role == Role.physician:
        q = q.where(CareAlert.provider_id == ctx.provider_id)
    if status != "all":
        q = q.where(CareAlert.status == status)
    rows = db.execute(q.order_by(CareAlert.created_at.desc())).all()
    out = [_alert_out(a, p) for a, p in rows]
    out.sort(key=lambda al: wellness.severity_rank(al.severity), reverse=True)
    return out


def _set_alert_status(db: Session, ctx: SessionContext, alert_id: UUID, new_status: str) -> Alert:
    _require_doctor(ctx)
    alert = db.get(CareAlert, alert_id)
    if alert is None:
        raise AppError("Alert not found.", 404)
    patient, _ = _doctor_patient(db, ctx, alert.patient_id)
    if alert.status == "resolved":
        raise AppError("Alert is already resolved.", 409)
    alert.status = new_status
    if alert.acknowledged_by is None:
        alert.acknowledged_by = _actor_name(db, ctx)
        alert.acknowledged_at = _now()
    db.commit()
    db.refresh(alert)
    return _alert_out(alert, patient)


@router.post("/doctor/alerts/{alert_id}/acknowledge", response_model=Alert)
def acknowledge_alert(
    alert_id: UUID, ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)
) -> Alert:
    return _set_alert_status(db, ctx, alert_id, "acknowledged")


@router.post("/doctor/alerts/{alert_id}/resolve", response_model=Alert)
def resolve_alert(
    alert_id: UUID, ctx: SessionContext = Depends(get_current_context), db: Session = Depends(get_db)
) -> Alert:
    return _set_alert_status(db, ctx, alert_id, "resolved")
