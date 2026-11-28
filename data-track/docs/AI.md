# AI layer (`ai_layer/`)

Claude-powered front line for Track B. A separate service (port **8020**) that talks to the data API
(port **8010**) over REST only - it has no database access, so every read/write goes through the same
validation, state machine and audit trail as the staff UI (audit actor: `ai:claude`).

```bash
uvicorn app.main:app --port 8010            # data API
uvicorn ai_layer.app:app --port 8020        # AI layer  (docs: http://127.0.0.1:8020/docs)
python -I scripts/smoke_ai.py               # end-to-end demo against the seeded data
```

## Modes
| Mode | When | Behaviour |
|---|---|---|
| **live** | `ANTHROPIC_API_KEY` (or `ant auth login` profile) is set | Claude does extraction, classification, the chat tool loop and the clinician brief |
| **rules** | no credentials, or `AI_MODE=mock` | Deterministic EN/Kiswahili regex/keyword engine over the *same tools* - the whole demo works offline |

`GET /ai/health` reports the active mode. Any live-call error or refusal **degrades to rules** for that
request, so a patient always gets an answer. Config (`.env` or env): `AI_MODE=auto|live|mock`, `AI_FALLBACKS=1` (server-side refusal fallback beta; `0` on platforms
without it), `DATA_API_URL`, `AI_API_KEY`, and the model routing below.

## Models: right-sized per job (measured, `scripts/bench_models.py` + `scripts/bench_chat.py`)
| Job | Default | Why |
|---|---|---|
| Chat tool loop (`/ai/chat`) | `claude-sonnet-5-5` (effort `low`, thinking `between_tools`) | passed every identity/injection/medical-advice scenario in both runs |
| Booking extraction, check-in classification | `claude-haiku-5-5` (thinking off, effort `low`) | schema-constrained; 8/8 correct on the benchmark set |
| Clinician brief | `claude-sonnet-5-5` | clinician-facing, low volume |

Override: `AI_MODEL=<id>` forces one model for everything; or `AI_MODEL_CHAT`, `AI_MODEL_EXTRACT`, `AI_MODEL_BRIEF`,
`AI_CHAT_EFFORT`, `AI_FAST_THINKING=0`.

| Measured vs the old all-Opus-5.5 setup | Opus | New default |
|---|---|---|
| Chat turn (2 model rounds) | ~4.2 s, $0.032 | ~3.4 s, $0.016 |
| Booking extraction | $0.0084 | $0.0002 (~40x cheaper), same latency |
| Check-in classification | $0.0049 | $0.0001 (~40x cheaper) |

Speed came mostly from fewer round-trips, not a smaller model: `find_patient(include_lab_status=true)` returns lab status in the
same call as identity verification (2.5 -> 2.0 rounds per turn). Haiku for *chat* is another ~5x cheaper and a bit faster
(~$0.0008/turn, ~2.7 s) but failed the core lab-status scenario once in two runs, so it is not the default - try it with
`AI_MODEL_CHAT=claude-haiku-5-5` and re-run `scripts/bench_chat.py` if volume justifies it. Benchmarks are small samples
(4-6 cases per workload, 1-2 runs) - treat the ratios as indicative, and re-run them after changing prompts or models.

## Endpoints
| Endpoint | What it does |
|---|---|
| `POST /ai/chat` | Conversational assistant (WhatsApp/SMS/web): lab status, booking, FAQ, check-in, emergencies. `{session_id, message, channel, sender_phone?, language?}` |
| `POST /ai/booking/intake` | Free text / voice-note **transcript** (EN/SW) -> structured booking in the data API + the reply to send, incl. suggested slots or what is missing |
| `POST /ai/checkin/reply` | Classify a reply to "how are you feeling?" (better/same/worse, rating, returned?), record it, answer; *worse* raises a nurse callback |
| `GET /ai/patients/{id}/brief` | One-screen clinician brief with a **same-name warning** (right patient, right record) |
| `GET /ai/tests/explain?q=FBC` | Test alias -> canonical test + plain-language explanation |
| `GET /ai/knowledge/search?q=` | BM25 over hospital KB + test glossary |

Voice notes: Claude does not take audio, so speech-to-text happens upstream (the project already has
ElevenLabs) and the transcript is posted as `text` with `channel: "voice"`.

## Safety design (read this before changing anything)
1. **Emergencies never depend on the model.** `rules.detect_emergency` (EN + Kiswahili red flags: chest pain,
   breathing, bleeding, seizure, unconscious, stroke, self-harm, infant/pregnancy danger) runs *first* in chat,
   booking intake and check-ins. A match returns a fixed emergency reply and raises a staff task - the LLM is not called.
   The model's own `red_flag` output is an additional trigger, never the only one.
2. **No false claims.** "We have alerted our staff" is appended only if the staff task was actually created; if the
   data API is down the advice still goes out, `flag_failed: true` is returned, and an error is logged.
3. **Right patient, right record - enforced in code, not just the prompt** (`tools.py`): records are reachable only
   after `find_patient` verifies a date of birth that *equals* the record's DOB plus a name/phone/ID; ambiguous
   matches ask for another identifier without revealing how many people share a name; patient-scoped tools
   (`get_lab_status`, `record_checkin`) refuse to run for anyone but the verified patient; tools return minimum-necessary
   fields (no phone numbers, no other patients).
4. **No clinical advice.** The assistant sees step/status/desk/ETA only - never result values - and the prompt forbids
   interpretation, diagnosis and dosing; "what does it mean" routes to booking a review.
5. **Prompt injection:** patient text is declared untrusted in every prompt; tools are the only action surface and are
   authorized per session; there are no tools that write clinical data.
6. **RAG scope:** retrieval covers the hospital KB and test glossary only. Patient facts come from the API for the one
   verified patient - never by similarity search, so there is no cross-patient leakage.

## Claude API notes (Sonnet 5.5 / Haiku 5.5)
Sonnet 5.5 cannot disable thinking (`{type:"disabled"}` is a 400) so chat sends `thinking: {type:"between_tools"}`; Haiku 5.5
extraction sends `disabled`; effort via `output_config.effort`. If a tuned request is rejected (400) the wrapper retries once with a
minimal request. No forced `tool_choice` (400 on these models) - tools run on `auto` and arguments are validated in code,
structured outputs use `output_config.format` JSON schema, thinking blocks are appended back unchanged, all tool results of
a turn go back in one user message, and the server-side refusal fallback beta is on by default.

## Tests
`pytest tests/test_ai.py` (29 tests): emergency recall + false-positive guards, EN/SW extraction, identity guardrails,
full conversations against the real data API, the live tool loop with a scripted fake Claude (message shape, no forced
tool choice, one-message tool results), refusal/outage degradation, and the "never claim an alert that didn't happen" cases.

**Verified live (2026-11-29):** `scripts/smoke_ai.py` against the seeded data - booking extraction with structured
outputs, the multi-turn tool loop (identity gate -> lab status with the stuck CBC flagged to staff), wrong-DOB refusal,
Kiswahili, refusal to interpret results/dose, prompt-injection refusal, emergency short-circuit, check-in classification and the
clinician brief all behaved as designed. 
The suite never calls the paid API: `tests/conftest.py` forces `AI_MODE=mock`, and live-path tests inject a fake client.
Credentials: put `ANTHROPIC_API_KEY` in the repo-root `.env` (git-ignored) or `data-track/.env`; `ai_layer/config.py` loads both.
