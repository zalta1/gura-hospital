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

### /ai (extends PR #2 endpoints, no duplicates)
- `POST /ai/parse-booking` and `POST /ai/explain-status` keep their shapes; parse-booking runs `detect_emergency`
  first and adds `emergency: {categories, reply}` when matched; extra extracted fields from `rule_extract_booking`
  are merged in additively.
- New: `POST /ai/triage {text}` -> `{emergency, categories, language, reply}`;
  `POST /ai/classify-checkin {text}` -> `{label, confidence, mode}`;
  `POST /ai/explain-test {name}` -> test alias explainer; `GET /ai/knowledge/search?q=&k=` -> BM25 over knowledge-base/.
