# Person 1 APIs: labs, bookings, referrals, engagements, AI

Backend: `backend/` (FastAPI + SQLAlchemy, SQLite by default). All seed data is synthetic (`SYN ...`, `GURA-SYN-000x`).
Rules baked into the API: staff approve every outbound message, AI never books and never interprets results.

## Run locally

```bash
cd backend
python -m venv .venv
# Windows: .venv/Scripts/python.exe   |   macOS/Linux: .venv/bin/python
.venv/Scripts/python.exe -m pip install -r requirements.txt
.venv/Scripts/python.exe -m app.seed_p1            # idempotent synthetic seed (org, staff, SYN patients, labs, ...)
.venv/Scripts/python.exe -m uvicorn app.main:app --port 8000 --reload
```

- `/auth/demo-login` only works when `ENVIRONMENT` is local/dev/test and demo login is enabled in settings.
- AI endpoints use Claude only if `ANTHROPIC_API_KEY` is set in the environment (optional `ANTHROPIC_MODEL`, default `claude-sonnet-4-5`). Without a key, or on any Claude error/timeout (8s)/invalid output, they return a deterministic fallback (`"source": "fallback"`). The key is never logged or returned.
- Interactive docs: http://localhost:8000/docs

## Test

```bash
cd backend
.venv/Scripts/python.exe -m pytest tests/test_p1_*.py -q     # Person 1 suites (temp SQLite DB, no API key needed)
.venv/Scripts/python.exe -m pytest -q                         # whole suite
```

## curl walkthrough

Errors are always `{"detail": "..."}` (400/401/403/404/409/422).

### Tokens

```bash
# Staff token
TOKEN=$(curl -s -X POST localhost:8000/auth/demo-login \
  -H 'content-type: application/json' -d '{"persona":"staff"}' | jq -r .access_token)
STAFF="Authorization: Bearer $TOKEN"

# Patient token (phone + Hospital ID must belong to the same patient, else generic 401)
PTOKEN=$(curl -s -X POST localhost:8000/auth/patient-token \
  -H 'content-type: application/json' \
  -d '{"phone":"0700 000 101","hospital_id":"GURA-SYN-0001"}' | jq -r .access_token)
PATIENT="Authorization: Bearer $PTOKEN"
```

### Labs

```bash
# Staff: by Hospital ID (or ?phone=..., or no filter = latest 100)
curl -s -H "$STAFF" 'localhost:8000/labs/status?hospital_id=GURA-SYN-0001' | jq

# Patient: only their own labs (query params ignored, no notes)
curl -s -H "$PATIENT" localhost:8000/labs/status | jq

# Staff: stuck labs, oldest first
curl -s -H "$STAFF" localhost:8000/labs/stuck | jq

# Staff: move a lab forward (ordered -> sample_collected -> in_lab -> resulted -> released, or -> cancelled)
LAB_ID=$(curl -s -H "$STAFF" localhost:8000/labs/stuck | jq -r '.labs[0].id')
curl -s -X POST -H "$STAFF" -H 'content-type: application/json' \
  localhost:8000/labs/$LAB_ID/transition -d '{"to_status":"resulted","reason":"Analyser back online"}' | jq
# Illegal transition -> 409
```

### Bookings

```bash
# Staff or patient (patient bookings are tied to their own record). Same idempotency_key -> 200 with the existing booking.
curl -s -X POST -H "$STAFF" -H 'content-type: application/json' localhost:8000/bookings -d '{
  "patient_name":"SYN Achieng Otieno","phone":"0700 000 103","hospital_id":"GURA-SYN-0003",
  "department":"Diabetes clinic","preferred_date":"2026-12-03","preferred_time_window":"morning",
  "reason":"Reschedule missed visit","source":"web","idempotency_key":"demo-001"}' | jq

# Staff: list (optional ?status=requested|confirmed|rescheduled|slipped|cancelled)
curl -s -H "$STAFF" 'localhost:8000/bookings?status=slipped' | jq
```

### Referrals

```bash
curl -s -X POST -H "$STAFF" -H 'content-type: application/json' localhost:8000/referrals -d '{
  "patient_name":"SYN Faith Njeri","phone":"0700 000 301","camp_name":"SYN Kibera Community Camp",
  "camp_date":"2026-11-24","referred_to_department":"Ophthalmology","reason":"Camp eye screening referral"}' | jq

curl -s -H "$STAFF" localhost:8000/referrals/pending | jq    # pending + contacted, oldest camp first
```

### Engagements (staff approval before anything is sent)

```bash
# Outbound -> status pending_approval (+ an item in the /reviews queue). Inbound -> received.
ENG_ID=$(curl -s -X POST -H "$STAFF" -H 'content-type: application/json' localhost:8000/engagements -d "{
  \"related_type\":\"lab\",\"related_id\":\"$LAB_ID\",\"channel\":\"sms\",\"direction\":\"outbound\",
  \"message\":\"Habari, your lab test is ready. Please visit Gura Hospital.\"}" | jq -r .id)

# Approve (or {"approve":false} to reject). Approval dispatches sms/whatsapp through app/messaging
# (fake provider by default, no real SMS) -> status "sent" with provider_message_id/sent_at.
# On failure it stays "approved" with delivery_error; retry with POST /engagements/$ENG_ID/send.
curl -s -X POST -H "$STAFF" -H 'content-type: application/json' \
  localhost:8000/engagements/$ENG_ID/approve -d '{"approve":true}' | jq

# History (staff): optional ?patient_id=...&status=...
curl -s -H "$STAFF" 'localhost:8000/engagements?status=sent' | jq
```

### AI helpers

```bash
# Draft only: never creates a booking; needs_staff_review is always true. Staff or patient token.
curl -s -X POST -H "$STAFF" -H 'content-type: application/json' localhost:8000/ai/parse-booking \
  -d '{"text":"Habari, I want to see the eye doctor next Tuesday morning, my number 0712 345 678"}' | jq
# -> {"department":"ophthalmology","preferred_date":"YYYY-MM-DD","preferred_time_window":"morning",
#     "phone":"+254712345678","confidence":0.9,"needs_staff_review":true,"source":"fallback"}
# Fallback understands some Swahili: macho (eye), mtoto (child), meno (teeth), kisukari (diabetes),
# leo/kesho/keshokutwa, Jumatatu..Jumapili, asubuhi/mchana/jioni.

# Plain-language workflow status (no results, no clinical interpretation). Patients: own labs only (404 otherwise).
curl -s -X POST -H "$PATIENT" -H 'content-type: application/json' localhost:8000/ai/explain-status \
  -d "{\"lab_id\":\"$LAB_ID\"}" | jq
# (LAB_ID above is SYN-0001's CBC, so the SYN-0001 patient token may explain it)
# -> {"lab_id":"...","status":"resulted","explanation":"Status: \"Result ready, waiting for doctor review\". ... If you feel unwell,
#     contact the hospital or go to emergency.","source":"fallback"}
```

Claude output for explain-status is rejected (fallback used) if it contains diagnosis/result/treatment wording; only workflow facts (status label, time in status, delayed flag, priority) are sent to Claude, never the test name, notes or patient identity.
