# Gura Care Connect — integration contract (hackathon, 29 Nov 2026)

Fictional data only. No diagnosis anywhere. Red flags come ONLY from wellness-check answers and
alert the DOCTOR only (the patient just sees "Thanks, your doctor will review your answers").

## Data (backend/app/db/models_care.py — already committed, do not rename fields)
- `CareAssignment` patient -> treating Provider (existing Gura doctors in `seed.PHYSICIANS`), visit_reason (non-diagnostic), visit_date, ward.
- `CareMessage` sender patient|doctor|system, kind chat|wellness|ai_draft, status sent|draft|rejected. Drafts never shown to patients.
- `WellnessCheck` answers JSON + red_flags JSON list of {code,label,severity}.
- `CareAlert` severity high|medium, reasons list, status open|acknowledged|resolved.

## Seed (role A): `python -m app.seed_care` (idempotent, runs after `python -m app.seed`)
- 20 patients built from xtensionlabs' data-track demo data (branch brian-terer: data-track/seed/demo.py names &
  scenarios, seed/sample_camp.csv). Kenyan-style fictional names incl. the official pair Mohammed Ahmed / Mohamed Ahmed.
  MRNs `GH-2xxxx`, phones `+2547xxxxxxxx` (fictional), is_synthetic.
- Each patient gets one CareAssignment to an existing Provider (spread across >=5 doctors; amara-velloso gets >=4).
- Every assigned provider gets a physician User (email `<first>.<last>@gura.example`, password = existing physician demo
  password from seed.py) so `/auth/login` works.
- 2-4 seeded chat messages per patient; 3 patients have a past wellness check, 2 with an open CareAlert.

## Data (role A — implemented in `backend/app/seed_care.py`)
- xtensionlabs' separate `data-track/` app (branch brian-terer) was **dropped; only its data was ported**. Names and scenarios
  come from `data-track/seed/demo.py` (Amina Wanjiru, three John Kamaus with different DOBs/doctors, Baraka Otieno,
  Fatuma Juma (Kiswahili), booking-sample people Mary Njeri / Hassan Ali / Linet Chebet / Joyce, walk-ins) and the camp
  CSV, copied verbatim to `backend/app/data/sample_camp.csv` (5 named attendees; the blank row is skipped).
- Official pair: Mohammed Ahmed (Dr. Velloso, "Blood pressure review") and Mohamed Ahmed (Dr. Castellanos,
  "Post-op wound check"), both in Ward 4B.
- MRNs `GH-20001`..`GH-20020`, `preferred_timezone=Africa/Nairobi`, fictional `+2547…` phones; `CareAssignment.source="data-track"`.
- 10 doctors used; amara-velloso has 4 patients. Doctor logins: `<first>.<last>@gura.example` / `gura-physician-demo`.
- Wellness checks: Baraka (no flags), John Kamau b.1981 (chest pain + pain 8 → open HIGH alert, Dr. Velloso),
  Fatuma Juma (fever + feeling worse → open MEDIUM alert, Dr. Whitfield).
- Run: `cd backend && python -m app.seed && python -m app.seed_care` (re-runs create nothing). Test: `tests/test_care_seed.py`.

## API (FastAPI router `backend/app/api/routes/care.py`, prefix `/care`; frontend calls `/api/care/...`)
Demo pickers are allowed only when `settings.allow_demo_login` and environment in local/dev/development/test (same gate as /auth/demo-login); otherwise 403.

Public demo:
- `GET  /care/demo-patients` -> `[{patient_id, name, mrn, doctor_name, doctor_specialty, visit_reason, ward}]`
- `GET  /care/demo-doctors`  -> `[{provider_id, name, specialty, patient_count, open_alerts}]`
- `POST /care/patient-session {patient_id}` -> `{access_token, token_type:"bearer", role:"patient", patient_id}`
- `POST /care/doctor-session {provider_id}` -> `{access_token, token_type:"bearer", role:"physician", provider_id, name}`
  (token must carry provider_id; ensure the provider has a User, create one if missing)

Patient (Bearer patient token; only own data):
- `GET  /care/me` -> `{patient:{id,name,mrn}, doctor:{provider_id,name,specialty}, visit_reason, ward}`
- `GET  /care/me/messages` -> `[Message]` (status=sent only)
- `POST /care/me/messages {body}` -> `Message`
- `GET  /care/wellness/questions` -> `[{id, text, text_sw, type:"choice"|"scale"|"yesno"|"text", options?}]`
- `POST /care/me/wellness {answers:{<id>: value}}` -> `{check_id, message:"Thanks..."}` (NO red flags in the response)

Doctor (Bearer physician token with provider_id; staff/admin may see all):
- `GET  /care/doctor/patients` -> `[{patient_id,name,mrn,visit_reason,ward,last_message,last_message_at,unread,open_alerts,max_severity}]` sorted alerts first
- `GET  /care/doctor/patients/{patient_id}` -> `{patient, assignment, messages:[Message incl. drafts], wellness_checks:[...], alerts:[Alert]}` (marks patient msgs read)
- `GET  /care/doctor/patients/{patient_id}/brief` -> `{mode:"rules"|"live", brief, namesakes, namesake_patients:[{patient_id,name,mrn,ward,doctor_name}], generated_at}`
  (same auth as patient detail; same-name warning after normalisation, e.g. Mohammed/Mohamed Ahmed; ends "AI-drafted from the hospital record — verify before acting.")
- `POST /care/doctor/patients/{patient_id}/messages {body}` -> `Message` (typed reply, sent immediately)
- `POST /care/doctor/patients/{patient_id}/ai-draft` -> `Message` (status=draft, kind=ai_draft; text from app/services/ai.py helpers, offline fallback; Claude only if ANTHROPIC_API_KEY)
- `POST /care/doctor/messages/{message_id}/approve {body?}` -> `Message` (draft -> sent, optional edit, approved_by/at)
- `POST /care/doctor/messages/{message_id}/reject` -> `Message`
- `GET  /care/doctor/alerts?status=open` -> `[Alert]`
- `POST /care/doctor/alerts/{alert_id}/acknowledge` / `/resolve` -> `Alert`

`Message = {id, patient_id, provider_id, sender, kind, status, body, created_at, approved_by}`
Doctor patient detail messages additionally carry `safety_flags: [<emergency category>]` (rules.detect_emergency on
patient chat messages, computed on read; never on patient endpoints; never creates a CareAlert). Doctor patient rows carry
`chat_safety_flag: bool` (any of the last 10 patient messages flagged). AI draft uses the urgent template when the latest
patient chat message is flagged.
`Alert = {id, patient_id, patient_name, severity, reasons:[{code,label,severity}], status, created_at, wellness_check_id}`

## Wellness questions & rules (backend/app/services/wellness.py)
ids: `feeling` (better|same|worse), `pain` (0-10), `fever` (yes/no), `breathing` (difficulty breathing), `chest_pain`,
`fainting` (fainting/confusion), `medicines` (taking medicines as prescribed yes/no), `notes` (optional free text, type "text").
- HIGH: breathing=yes, chest_pain=yes, fainting=yes, pain>=8
- MEDIUM: fever=yes, feeling=worse, medicines=no, pain 6-7
- notes: each `rules.detect_emergency` category -> HIGH `emergency_<category>` ("Free-text mentions: ..."); 
  `rules.rule_classify_checkin` worse/needs_callback -> MEDIUM `checkin_worse`.
Every submitted check is stored as a `kind=wellness`, sender=patient CareMessage summarising the answers (visible to both).
Any flag -> one CareAlert (severity = max of flags) for the assigned doctor. The alert is doctor-only.

## Frontend (role C)
- `/care` demo patient picker -> `/care/patient/$patientId` patient portal with PHONE SIMULATOR (chat bubbles with doctor,
  composer, "Wellness check" button walks the questions inside the phone; poll messages every 3s).
- `/care/doctor` doctor picker -> `/care/doctor/$providerId` inbox: patient list (red-flag badges), conversation pane
  (drafts shown with Approve/Edit/Reject), composer, "Draft with AI" button, alerts panel with Acknowledge/Resolve.
- Use `apiFetch` from `src/lib/api.ts` (VITE_API_URL default `/api`, Vite proxies to 127.0.0.1:8000). Store tokens with storeAuth.
