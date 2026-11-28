# Person 1 Build Plan: Core Platform & APIs (Gura Hospital, Claude Impact Lab: Health)

Owner: Brian (Backend Person 1). Branch: `p1-core-apis`. Code: `backend/app/` (FastAPI + SQLAlchemy 2, SQLite by default via `DATABASE_URL`, Postgres in Docker).
Rules: fictional/synthetic data only (every seed row has `is_synthetic=True` and names/notes say SYNTHETIC). Staff decide: no outbound message is sent without staff approval. No diagnosis: AI only explains status/logistics.
Timeline (Nairobi): M1 skeleton 12:30 AM -> M2 bookings/referrals 2:00 -> M3 engagements+auth 3:00 -> M4 AI wrappers+tests 4:00 -> freeze 4:15 -> hand-in 5:00.

## Reuse (do not rewrite)
- `Patient` (has `mrn` = Hospital ID, `phone`), `Organization`, `User/UserRole/Role`.
- JWT: `app/core/security.py` (`create_access_token`, `decode_token`), `app/api/deps.py` (`get_current_context`, `require_roles`; accepts `Authorization: Bearer` or `X-API-Token`).
- `/auth/login`, `/auth/demo-login` (staff persona), `AppError` (`{"detail": ...}`), HITL `/reviews` queue + `AgentAction`/`ReviewStatus`.
- Tables auto-create in local env (`Base.metadata.create_all` in lifespan) -> no Alembic needed tonight (add a migration only if time allows).

## Files (new unless marked)
| File | Purpose |
|---|---|
| `app/db/models.py` (edit, append) | `LabOrder`, `LabStatusHistory`, `BookingRequest`, `ReferralEvent`, `EngagementLog` + enums |
| `app/services/__init__.py` | package |
| `app/services/lab_status.py` | state machine, `transition()`, `is_stuck()`, `stuck_labs()` |
| `app/services/ai.py` | `parse_booking(text)`, `explain_status(lab)`; Claude if `ANTHROPIC_API_KEY` set, deterministic fallback otherwise |
| `app/api/schemas_p1.py` | Pydantic request/response models below |
| `app/api/routes/labs.py` | `GET /labs/status`, `POST /labs/{id}/transition` (staff), `GET /labs/stuck` (staff) |
| `app/api/routes/bookings.py` | `POST /bookings`, `GET /bookings` (staff) |
| `app/api/routes/referrals.py` | `POST /referrals`, `GET /referrals/pending` |
| `app/api/routes/engagements.py` | `POST /engagements`, `POST /engagements/{id}/approve` (staff) |
| `app/api/routes/ai.py` | `POST /ai/parse-booking`, `POST /ai/explain-status` |
| `app/api/routes/auth.py` (edit) | add `POST /auth/patient-token` (phone + Hospital ID) |
| `app/api/router.py` (edit) | include new routers |
| `app/seed_p1.py` | idempotent synthetic seed (`python -m app.seed_p1`) |
| `tests/test_p1_*.py` | pytest with FastAPI `TestClient` on a temp SQLite DB |

## Schemas (SQLAlchemy, all have `id` UUID PK, `organization_id` FK, `created_at`, `is_synthetic` bool)
- **lab_orders**: patient_id FK, test_code str(32) e.g. `CBC`, test_name str, status enum LabStatus, ordered_by str, priority enum(`routine`,`urgent`) , status_changed_at datetime, expected_tat_hours int (default 24), notes text nullable.
- **lab_status_history**: lab_order_id FK, from_status nullable, to_status, changed_by str, reason text nullable, changed_at datetime.
- **booking_requests**: patient_id FK nullable, patient_name, phone, hospital_id (mrn) nullable, department str, preferred_date date nullable, preferred_time_window str nullable (`morning|afternoon|evening`), reason text (logistics only), source enum(`web`,`sms`,`whatsapp`,`camp`,`staff`), status enum(`requested`,`confirmed`,`rescheduled`,`slipped`,`cancelled`), scheduled_for datetime nullable, idempotency_key str nullable unique-per-org.
- **referral_events**: patient_id FK nullable, patient_name, phone, camp_name, camp_date date, referred_to_department, reason text, status enum(`pending`,`contacted`,`booked`,`closed`,`lost`), booking_request_id FK nullable, last_contacted_at nullable.
- **engagement_logs**: patient_id FK nullable, related_type str (`lab`,`booking`,`referral`), related_id UUID nullable, channel enum(`sms`,`whatsapp`,`call`,`in_person`), direction enum(`outbound`,`inbound`), message text, status enum(`pending_approval`,`approved`,`sent`,`rejected`,`received`), created_by str, approved_by str nullable, approved_at nullable.

## Lab state machine
`ordered -> sample_collected -> in_lab -> resulted -> released`; any non-final -> `cancelled`. `released`/`cancelled` are final. Illegal transition -> `AppError(409)`. Every transition writes `lab_status_history` and updates `status_changed_at`.
Stuck thresholds (hours in current status; urgent = half): ordered 4, sample_collected 2, in_lab 24, resulted 4 (resulted but not released = classic "result ready, patient never told"). `is_stuck` returns `{stuck: bool, hours_in_status, threshold_hours}`.
Patient-facing labels (no clinical values ever returned to patients): ordered "Test ordered", sample_collected "Sample taken", in_lab "Being processed", resulted "Result ready, waiting for doctor review", released "Ready: please collect / see your doctor", cancelled "Cancelled, contact reception".

## Endpoint contracts
Auth: staff = JWT from `/auth/login` or `/auth/demo-login {"persona":"staff"}` (roles staff/physician/admin). Patient = JWT from `/auth/patient-token`.
- `POST /auth/patient-token` `{"phone":"+254700000101","hospital_id":"GURA-SYN-0001"}` -> `{"access_token","token_type":"bearer","role":"patient","patient_id"}`; 401 if phone+mrn don't match same patient (generic message, no enumeration). Normalise phone (strip spaces, `07..` -> `+2547..`).
- `GET /labs/status?hospital_id=&phone=&lab_id=` -> patient token: only own labs (query ignored); staff: by hospital_id or phone, or all if none (limit 100). 200 `{"patient":{"id","name","hospital_id"},"labs":[{"id","test_code","test_name","status","status_label","priority","status_changed_at","hours_in_status","stuck","threshold_hours","history":[{"from_status","to_status","changed_at","changed_by"}]}]}`. 404 if no patient. Patient view omits `notes`.
- `POST /labs/{id}/transition` (staff) `{"to_status":"in_lab","reason":"..."}` -> lab object; 409 illegal.
- `GET /labs/stuck` (staff) -> `{"labs":[...]}` stuck only, oldest first.
- `POST /bookings` (staff or patient; patient forces own patient_id) `{"patient_name","phone","hospital_id"?,"department","preferred_date"?,"preferred_time_window"?,"reason"?,"source":"web","idempotency_key"?}` -> 201 booking object `{"id","status":"requested",...}`. Same idempotency_key returns existing (200). Validation: phone E.164-ish, department non-empty, date not in the past.
- `GET /bookings?status=` (staff) -> `{"bookings":[...]}`.
- `POST /referrals` (staff) `{"patient_name","phone","camp_name","camp_date","referred_to_department","reason","hospital_id"?}` -> 201 referral `{"id","status":"pending",...}`.
- `GET /referrals/pending` (staff) -> `{"referrals":[{..., "days_since_camp", "contacted": bool}]}` status in (pending, contacted), oldest camp first.
- `POST /engagements` (staff) `{"patient_id"?,"related_type","related_id"?,"channel","direction":"outbound","message"}` -> 201 with `status:"pending_approval"` for outbound (also creates an `AgentAction` pending_review so it shows in `/reviews`); inbound -> `received`. Nothing is actually sent (Person 2 owns sending; they read approved rows).
- `POST /engagements/{id}/approve` (staff) `{"approve":true}` -> status `approved` or `rejected`, approved_by set.
- `POST /ai/parse-booking` `{"text":"Habari, I want to see the eye doctor next Tuesday morning, my number 0712 345 678"}` -> `{"department":"ophthalmology","preferred_date":"YYYY-MM-DD"|null,"preferred_time_window":"morning"|null,"phone":"+254712345678"|null,"confidence":0.0-1.0,"needs_staff_review":true,"source":"fallback"|"claude"}`. Never books; output is a draft for staff/POST /bookings.
- `POST /ai/explain-status` `{"lab_id"}` -> `{"lab_id","status","explanation","source"}` plain-language, no clinical interpretation, always ends "If you feel unwell, contact the hospital or go to emergency." Patient can only explain own labs.
Errors: always `{"detail": "..."}` with 400/401/403/404/409/422.

## AI wrapper rules
`app/services/ai.py`: if `ANTHROPIC_API_KEY` env set and `httpx` call succeeds within 8s, use Claude (model from env `ANTHROPIC_MODEL`, default `claude-sonnet-4-5`) with JSON-only prompt; else keyword/regex fallback (department keywords: eye->ophthalmology, child/baby->paediatrics, pregnan->maternity, teeth->dental, sugar/diabetes->diabetes clinic, else general OPD; weekdays/"tomorrow"/"today"; morning/afternoon/evening; Kenyan phone regex). Validate Claude output with the same Pydantic model; on any error fall back. Tests run without a key.

## Seed (`python -m app.seed_p1`, idempotent, all `is_synthetic=True`, names prefixed "SYN")
- Patients (create if missing, same org as existing seed): SYN Mohammed Ahmed `GURA-SYN-0001` +254700000101; SYN Mohamed Ahmed `GURA-SYN-0002` +254700000102; SYN Achieng Otieno `GURA-SYN-0003` +254700000103.
- Labs: STUCK: CBC for 0001 in `in_lab` since 30h ago (urgent); STUCK: Malaria RDT for 0003 `resulted` 6h ago, not released; IN PROGRESS: Lipid panel for 0002 `sample_collected` 30 min ago; RELEASED: HbA1c for 0001 (full history).
- Booking: SLIPPED: 0003 Diabetes clinic, scheduled 3 days ago, status `slipped`; plus one `requested`.
- Referrals: 2 from "SYN Kibera Community Camp" 5 days ago (one `pending`, one `contacted`).
- Engagement: one outbound pending_approval reminder for the stuck lab.

## Tests (`cd backend && python -m pytest tests/test_p1_*.py -q`)
Use a temp SQLite file: set `DATABASE_URL` before importing app (conftest in `tests/p1_conftest` style fixture inside test file or `tests/conftest.py` only if none exists), `create_all`, run seed, `TestClient(create_app())`.
1. State machine: legal path ok, illegal -> 409, history rows written, stuck detection (urgent halves threshold).
2. `GET /labs/status`: staff by hospital_id; patient token sees only own labs; no auth -> 401; unknown -> 404.
3. `/auth/patient-token`: right pair 200, wrong pair 401.
4. Bookings: create 201, idempotent repeat, past date 422.
5. Referrals: create + appears in pending; patient token -> 403.
6. Engagements: outbound -> pending_approval + review row; approve flips status.
7. AI: parse-booking fallback extracts department/phone/time window; explain-status contains no diagnosis words and the safety line.
Also keep existing suite green: `python -m pytest -q`.

## Milestones (commit + push after each)
- **M1 (by 12:30 AM)**: models + lab_status service + `GET /labs/status` (staff JWT) + `GET /labs/stuck` + seed + tests 1-2. Commit `P1 M1: lab models, status service, GET /labs/status, synthetic seed`.
- **M2**: `POST /bookings`, `GET /bookings`, `POST /referrals`, `GET /referrals/pending` + tests 4-5.
- **M3**: `/auth/patient-token` + patient scoping on labs/bookings, `POST /engagements` + approve + tests 3, 6, lab transition endpoint.
- **M4**: `/ai/parse-booking`, `/ai/explain-status` + tests 7; README section `docs/hackathon/person1-api.md` with curl examples.
Demo smoke: `uvicorn app.main:app --port 8000`, `TOKEN=$(curl -s -XPOST localhost:8000/auth/demo-login -H 'content-type: application/json' -d '{"persona":"staff"}' | jq -r .access_token)`, `curl -H "Authorization: Bearer $TOKEN" 'localhost:8000/labs/status?hospital_id=GURA-SYN-0001'`.
