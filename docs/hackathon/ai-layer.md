# Gura AI layer (ported from xtensionlabs)

Credit: **xtensionlabs** built the original AI layer as a separate service in `data-track/ai_layer/`
(branch `brian-terer`, commit 3537ce9 "built ai model"). Brian decided to keep a single backend, so the best
parts are ported here as modules inside `backend/app/ai_layer/` that use the main models directly
(no second service, no REST calls to 8010/8020, no data-track folder).

## Contract for the port (29 Nov 2026, 2:30 AM)
- `app/ai_layer/rules.py` — xtensionlabs' deterministic rules, copied as-is: `detect_emergency` (EN + Kiswahili),
  `emergency_reply`, `detect_language`, `rule_extract_booking`, `rule_classify_checkin` (better/same/worse/returned).
  Rules ALWAYS run before any model; a model can never suppress an emergency.
- Modes: `GURA_AI_MODE` = `auto` (default: live if ANTHROPIC_API_KEY set, else rules) | `live` | `mock` (rules only).
  Tests must run in mock/rules mode; no live calls in tests.

### Care Connect (doctor-only red flags preserved)
- Wellness check gains an optional free-text question `notes` ("Anything else you want your doctor to know?").
  `detect_emergency(notes)` -> HIGH flag `emergency_<category>`; `rule_classify_checkin(notes)` = worse -> MEDIUM flag
  `checkin_worse`. These go into the same single doctor-only CareAlert. The patient still only sees the neutral thank-you.
- Chat messages from patients are NOT turned into alerts (Brian: red flags only from wellness answers). Instead the
  doctor-facing message JSON carries `safety_flags: [<emergency categories>]` computed on read, the console shows a
  red badge on that bubble, and the AI draft switches to the urgent "please come in / care team will call" template.
  Patient-facing message JSON never includes safety_flags.
- `GET /care/doctor/patients/{patient_id}/brief` -> `{mode:"rules"|"live", brief:str, namesakes:int,
  namesake_patients:[{patient_id,name,mrn,ward,doctor_name}], generated_at}` — one-page clinician brief with a same-name
  warning (e.g. Mohammed Ahmed / Mohamed Ahmed: name match after spelling normalisation). Never a diagnosis.

### /ai (extends PR #2 endpoints, no duplicates) — final shapes
All routes: `require_roles(staff roles + patient)` (same auth + per-user rate limit as before). Nothing is booked,
sent or alerted by these routes; emergency replies never claim staff were alerted.
- `POST /ai/parse-booking {text}` -> PR #2 fields unchanged `{department, preferred_date, preferred_time_window, phone,
  confidence, needs_staff_review:true, source:"fallback"|"claude"}` plus, additively:
  `emergency: null | {categories:[str], language:"en"|"sw", reply:str}` (rules run FIRST; on a match Claude is skipped)
  and rule fields `patient_name, dob, reason, clinic, preferred_time, language, urgency` (from `rule_extract_booking`,
  never overriding PR #2 keys; no extra model call).
- `POST /ai/explain-status {lab_id}` -> unchanged `{lab_id, status, explanation, source}`.
- `POST /ai/triage {text}` -> `{emergency:bool, categories:[str], language, reply:str|null, mode:"rules"}`.
- `POST /ai/classify-checkin {text}` -> `{label:"better"|"same"|"worse"|"unknown", confidence:0-1, mode:"rules"|"live",
  emergency, categories, language, needs_callback, rating, returned_to_hospital, sentiment, reply}`.
  Emergency wording forces `label:"worse"`, `needs_callback:true` regardless of the model.
- `POST /ai/explain-test {name, language?:"en"|"sw"}` -> `{query, found, match:"exact"|"fuzzy"|"none", confidence, code,
  name, category, desk, expected_minutes, aliases:[str], language, explanation}` (what a test is FOR, never a result).
  Codes match seeded `LabOrder.test_code` (CBC, MRDT, LIPID, HBA1C, …).
- `GET /ai/knowledge/search?q=&k=4` (k 1..10) -> `{query, results:[{id, source, title, text, score}]}`
  — BM25 over `knowledge-base/**/*.md` split by heading (title = heading trail), index cached per process.

### PR #2 reconciliation (`app/services/ai.py`)
- `parse_booking`: `rules.detect_emergency` first (union with existing behaviour); the model can't set/clear `emergency`.
- `draft_doctor_reply`: emergency wording in recent patient lines (EN/SW) also forces the fixed urgent template,
  in addition to open red flags. Diagnosis-language guards unchanged.
- PR #2's own Claude transport (`_claude_json`) also honours `GURA_AI_MODE=mock` (rules only, no paid calls), so one
  switch turns every model call off. Its tests set `GURA_AI_MODE=auto` and fake `httpx.post` with a fake key.

## What was ported / left out (and why)
Ported into `backend/app/ai_layer/`:
- `config.py` — modes `GURA_AI_MODE=auto|live|mock` + right-sized model per job (`AI_MODEL` override,
  `AI_MODEL_CHAT/BRIEF` = claude-sonnet-5-5, `AI_MODEL_EXTRACT` = claude-haiku-5-5, `AI_FAST_THINKING`,
  `AI_TIMEOUT_SECONDS`). Read from the environment at call time; no second Settings class / .env loader.
- `llm.py` — thin Claude client over **httpx** (no anthropic SDK): structured JSON via `output_config.format`, thinking
  off where allowed, 400 -> one minimal retry with JSON pulled from text, `stop_reason=refusal` -> `LLMRefusal`, every
  other failure -> `LLMError` (type only, key never logged). Callers fall back to rules. mock mode never posts.
- `prompts.py` — booking, check-in and clinician-brief prompts/schemas (chat-agent prompt dropped).
- `rag.py` — pure-Python BM25 over the repo `knowledge-base/` (his version read a JSONL corpus from the data service).
- `catalog.py` — his lab alias table as plain data (main backend has no catalog table); fuzzy match via stdlib
  `difflib` instead of rapidfuzz; malaria code renamed `MRDT` to match the seed.
- `workflows.py` — `triage`, `extract_booking`/`booking_intake`, `classify_checkin`, `explain_test`: pure functions,
  emergency rules first, model can only add a red flag.
- Tests: `backend/tests/test_ai_layer.py` (offline: key unset, mock mode, `httpx.post` booby-trapped; live path uses an
  injected fake transport).

Left out:
- Separate FastAPI app on 8020 (`app.py`) and the `data_client.py` REST layer — single backend by decision; workflows
  are pure functions over text and routes use the main models directly.
- Chat agent tool-loop (`agent.py`, `tools.py`) — built entirely on the REST data API (find_patient / lab status /
  followups); re-wiring identity verification onto main models safely was out of scope for tonight.
- Booking/check-in side effects from his workflows (creating bookings, emergency_flag followups, feedback rows) —
  the main backend owns those in /bookings and Care Connect; these endpoints return drafts/advice only.
- Clinician brief workflow — owned by the Care Connect `/care/doctor/patients/{id}/brief` route (other track);
  `BRIEF_SYSTEM` is available in `prompts.py`.
- Server-side refusal-fallback beta header and bench scripts — not needed for the demo; extra API surface/risk.
