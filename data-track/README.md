# Track B - Data & workflow backend (`data-track/`)

Owner: data engineer. Consumers: the AI engineer (Claude layer), the front-end, and the backend
team (messaging). Everything here is **synthetic** (Synthea) - no real patient data.

Hackathon context (Claude Impact Lab, Guru Nanak Ramgarhia Sikh Hospital): Track 2 *Front desk &
outreach* - "Where's my result?", camp referrals that get lost, booking requests that slip - plus the
retention loop from Track 1 (*follow-up after discharge*) and the "same service, different names" and
"right patient, right record" problems, which the data layer solves at the source.

## Quick start

```bash
cd data-track
python -m venv .venv && .venv\Scripts\activate          # Windows
pip install -r requirements.txt

python -I etl/fetch_subset.py --patients 2000            # ~10 min, pulls ~35 MB from Hugging Face
python -I etl/load_subset.py --reset                     # clean + load into SQLite (data/gura_track_b.db)
python -I seed/demo.py                                   # hand-crafted demo scenarios (idempotent; --force to rebuild)

uvicorn app.main:app --reload --port 8010
```

* API docs: http://127.0.0.1:8010/docs
* Staff desk (stuck labs, follow-ups, funnel, lookup): http://127.0.0.1:8010/admin
* Patient tracker ("Uber for labs", EN/Kiswahili): http://127.0.0.1:8010/track
* AI layer (Claude: booking intake, result-status assistant, check-ins, clinician brief): `uvicorn ai_layer.app:app --port 8020`, docs at http://127.0.0.1:8020/docs - see `docs/AI.md`
* Tests: `python -m pytest -q` (throwaway DB, 38 tests)

**Postgres instead of SQLite:** set `DATABASE_URL=postgresql+psycopg://user:pw@host/db` in
`data-track/.env`, `pip install "psycopg[binary]"`, re-run the load + seed. Same code, no changes.

## Key design decisions

| Question | Decision | Why |
|---|---|---|
| Graph DB for RAG? | **No. Relational (SQLite/Postgres) is the source of truth; RAG = embeddings over exported chunks** | See below. |
| SQLite or Postgres? | SQLite by default, Postgres-ready (SQLAlchemy 2.0, no dialect-specific SQL) | Zero setup for a hackathon; flip one env var for prod-like. |
| Synthea at scale | 2,000 cohort pulled via HTTP range reads of the first row groups (no 150 GB download) | Files are patient-ordered, so a contiguous cohort is cheap. |
| Messaging | **Not built here** (owned by backend team). We provide the queue + log tables and endpoints | `followup_tasks` is the outbox; `engagement_logs` is the record. |
| Auth | Optional shared `X-API-Key`; `X-Actor` / `X-Role` headers feed the audit trail | Enough for demo; swap for real auth later. |

### Why not a graph database?
The "graph" in this problem is shallow and fully known up front: patient -> visits -> lab orders ->
status history, patient -> referrals -> follow-up tasks. That is 1-2 joins, which Postgres does in
milliseconds, and we need **transactions** (atomic slot booking, append-only audit, state-machine
integrity) that a graph store would only complicate - plus one more service to run in 24 hours.
For RAG, graph DBs help with multi-hop reasoning across a huge knowledge graph; here retrieval is
"one patient's record + the test glossary + hospital FAQ". So:

1. Structured facts (status, stuck, funnel) -> SQL endpoints. The AI **calls tools**, it does not
   "retrieve" these - retrieval would risk stale/wrong lab status.
2. Fuzzy language ("FBC", "kipimo cha damu", misspellings) -> `test_aliases` + RapidFuzz
   (`/labs/tests/resolve`). Deterministic and testable.
3. Free-text knowledge -> `etl/export_rag_corpus.py` writes `data/rag/corpus.jsonl`
   (test glossary, per-patient summaries with `patient_id` metadata for **per-patient filtering**,
   hospital knowledge-base). The AI engineer embeds it into any vector store (pgvector / Chroma / FAISS).

If the team later wants multi-hop questions ("who else on this ward has the same name but different
diagnosis?"), generate a graph *view* from these tables (NetworkX / Postgres recursive CTE) - do not
make it the system of record.

## Data model

`patients` · `visits` · `test_catalog` + `test_aliases` · `lab_orders` + `lab_status_history` ·
`camps` + `referral_events` · `followup_tasks` · `clinic_slots` + `booking_requests` ·
`engagement_logs` · `audit_log` (append-only; every write endpoint records actor/action/entity).

### Lab state machine (`app/lab_state.py`)

```
ordered -> sample_taken -> in_lab -> processing -> ready -> collected      (cancelled allowed before ready)
```
No step-skipping, no going backwards, timestamps must be monotonic; each move writes
`lab_status_history` + `audit_log`. **Stuck** = time in the current stage > the stage limit
(ordered 60m, sample_taken 45m, in_lab 60m, processing = the test's expected turnaround, ready-not-collected
24h), halved for `urgent`, scaled by `STUCK_SCALE` (set `0.1` for a demo that trips flags fast).
Every lab view returns `stuck`, `stuck_reason`, `minutes_in_stage`, the **desk to ask**, the full
timeline, and a ready-to-send bilingual `patient_message` / `patient_message_sw`.

## API cheat-sheet (full contract in `app/schemas.py` and `/docs`)

Send `X-Actor: ai:claude` (or `staff:reception-1`, `patient:web`) on every call.

| Need | Call |
|---|---|
| Find a patient (fuzzy, disambiguates same names) | `GET /patients/search?name=&dob=&phone=&mrn=` -> `confidence: exact\|probable\|ambiguous\|none` + disambiguators |
| One consolidated record | `GET /patients/{id}/summary` |
| "Where's my result?" | `GET /labs/lookup?mrn=\|phone=\|name=&dob=` |
| Resolve a test name | `GET /labs/tests/resolve?q=FBC` |
| Create / advance lab order | `POST /labs/orders` · `POST /labs/orders/{no}/status` · `GET /labs/orders/{no}/history` |
| Camps | `POST /camps` · `POST /camps/{id}/referrals` · `POST /camps/{id}/referrals/csv` · `PATCH /referrals/{id}` · `GET /camps/{id}/funnel` |
| Booking intake (AI posts extraction) | `POST /bookings` -> returns `missing_fields`, `suggested_slots`, `reply_hint` (EN/SW) |
| Staff confirm | `GET /bookings/slots` · `POST /bookings/{id}/confirm {slot_id}` (atomic, no double-booking) |
| Outreach queue for the sender | `GET /followups/due` · `POST /followups/{id}/complete` · `GET /engagement?status=queued` |
| Log any message | `POST /engagement` |
| Retention loop | `POST /visits/{id}/discharge` · `POST /feedback` (a "worse" reply creates a `clinical_callback` task) |
| Dashboards | `GET /dashboard/summary` · `/stuck-labs` · `/pending-followups` · `/referral-funnel` |
| Audit | `GET /audit?entity_id=` |

### For the messaging / backend teammates
Planning is automatic (camp referral -> call/SMS sequence; discharge -> check-in +2d and appointment
reminder -24h; booking confirm -> queued confirmation). To send: poll `GET /followups/due`, send via
Twilio/Pingram, `POST /engagement` with the result, then `POST /followups/{id}/complete`. Queued
outbound texts (e.g. booking confirmations) are `GET /engagement?status=queued`.

### For the AI engineer
* Use tools (the endpoints above) for facts; use `corpus.jsonl` only for language/knowledge.
* Booking: extract `{patient_name, phone, dob, reason, clinic, preferred_date, preferred_time, language, urgency}`
  from the WhatsApp/SMS/voice text and `POST /bookings`; reply with `reply_hint`.
* Never act on an `ambiguous` patient match - ask for DOB/phone (the response includes a `hint`).
* Filter any patient-record retrieval by `metadata.patient_id`.

## Demo script (what the seed guarantees)
* **Amina Wanjiru** - CBC typed "FBC" **stuck in the lab 5 h** (red flag), lipid processing, HbA1c ready.
* **Three "John Kamau"s** with different DOBs/conditions - the wrong-patient trap; one has a stuck urgent U&E.
* **Fatuma Juma** (Kiswahili) - malaria result ready -> Kiswahili message.
* **Githurai camp** (60 referrals) - ~30% never contacted, overdue calls; funnel referred -> contacted -> booked -> attended.
* 30 post-discharge check-ins with replies; two "worse" replies raising clinical callbacks.
* 5 bilingual booking requests (complete, incomplete, urgent voice note) + a week of free slots.
* `seed/sample_camp.csv` - upload to a camp to show CSV import with a bad row reported.

See `docs/DATA.md` for exactly how the Synthea data was cleaned and what is real vs. synthesised.
