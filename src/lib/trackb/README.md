# Gura Care (Track B) — frontend module

Patient outreach and follow-up inside the Gura Hospital admin portal, built
from `Guru_Care_Frontend_Build_Structure.pdf` and `Track_B_Gura_Integration.pdf`.

## Run the demo

```bash
# .env.local (git-ignored)
VITE_PORTAL_LOCAL_DEMO=true
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_PUBLISHABLE_KEY=demo-placeholder

npm run dev            # sign in at /login as staff@gura.example / gura-demo-2026
npm run test:trackb    # behaviour tests for the demo store
```

Screens (Admin → **Gura Care** nav group): `/admin/outreach`,
`/admin/outreach/$journeyId`, `/admin/alerts`, `/admin/camps`,
`/admin/camps/$campId`, `/admin/simulator`.

Suggested demo script: Simulator → pick **GH-2041 Amina** (Swahili) → tap
_Wasiwasi_ (dizzy) → nurse alert + "a nurse will call" reply → tap _Dharura_
(red flag) → 911 instruction, emergency alert, journey paused → Alerts inbox →
acknowledge/resolve. Then Camps → Riverside → Start follow-up → Call list.
"Reset demo data" on the simulator restores the seed.

## Layout

| File | Purpose |
| --- | --- |
| `types.ts` | Shared client contract (mirrors the proposed Supabase tables) |
| `queries.ts` | The only data entry point for UI; demo vs live switch |
| `local-store.ts` | Demo implementation (localStorage, seeded from `src/mocks/trackb`) |
| `templates.ts` | Approved message templates + phone UI strings (en / sw / es) |
| `reply-rules.ts` | Demo reply routing (keywords) — routing, never diagnosis |
| `risk-rules.ts` | Camp BP / glucose flags — **placeholder thresholds** |
| `hooks.ts` | React Query key, live refresh, auth readiness |

## Live mode (FastAPI)

With `VITE_PORTAL_LOCAL_DEMO` unset/false, every `queries.ts` function calls
FastAPI `/trackb/*` through `apiFetch` (base `VITE_API_URL`, default `/api`,
Vite proxies to `127.0.0.1:8000`). Responses are camelCase and match `types.ts`.

```bash
cd backend
python -m app.seed_trackb           # optional: tables auto-seed on first request
python -m app.seed_trackb --reset   # wipe + re-seed Track B tables only
uvicorn app.main:app --reload
```

- Backend: `backend/app/api/routes/trackb.py` (routes), `app/services/trackb.py`
  (server port of `local-store.ts`), `app/services/trackb_rules.py` (port of
  `templates.ts`, `reply-rules.ts`, `risk-rules.ts`), `app/db/models_trackb.py`,
  seed JSON in `app/data/trackb/` (copied from `src/mocks/trackb`; keep in sync).
- Auth: staff / physician / admin FastAPI token. If none is stored,
  `queries.ts` signs in via the dev-only `/auth/demo-login` staff persona (which
  returns 403 outside local/dev). The `by` arguments are ignored live; the server
  records the authenticated user.
- After each mutation `queries.ts` fires `TRACKB_CHANGE_EVENT`, so
  `useTrackbLiveRefresh` refetches.
- Simulator endpoints exist (`/trackb/simulator/*`, `/trackb/reset-demo`), but
  the `/admin/simulator` screen still only renders in demo mode, so no real
  patient can be contacted from it.
- Rule changes must be made in BOTH the TS files and `trackb_rules.py`.

## Open items before live use

- Track B tables are demo-scoped (no `organization_id` / RLS) and use string
  ids + ISO timestamps; add tenancy + an Alembic migration before production.
- **Clinician sign-off** for `RISK_THRESHOLDS` (set `approvedBy`).
- **Native-speaker review** of Swahili and Spanish copy in `templates.ts`.
- Reply routing is keyword-based for the demo; the live version runs server-side.
- Later phases not built: B2 service lookup (`/admin/services`), B4 visit
  tracker (`/admin/tracker`, `/t/$code`).
