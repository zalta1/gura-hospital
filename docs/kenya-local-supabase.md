# African edition: local Supabase

This project uses a Supabase CLI/Docker stack dedicated to the African edition. It has its own project ID and ports; it must not connect to the US edition's Supabase stack.

## Prerequisites

- Docker Desktop running.
- Node.js and npm installed.
- Network access the first time the Supabase CLI or Docker images need to be downloaded.

## Start the database

From the African worktree root (`gura-hospital-africa`):

```powershell
npm run supabase:start
npx supabase status
```

The local endpoints are configured as:

| Service | Address |
| --- | --- |
| Supabase API | http://127.0.0.1:56521 |
| Postgres | 127.0.0.1:56522 |
| Supabase Studio | http://127.0.0.1:56523 |
| Mailpit email catcher | http://127.0.0.1:56524 |

The CLI prints the local anon key. Copy `.env.local.example` to `.env.local`, then replace the placeholder with the local anon key:

```powershell
Copy-Item .env.local.example .env.local
```

`.env.local` is ignored by Git. Use only the local publishable/anon key in the browser; never put a service-role or secret key in a `VITE_` variable. Public self-signup is disabled in this setup until the patient enrollment flow is built.

## Stop the database

```powershell
npm run supabase:stop
```

## Rebuild the local database from migrations and seed

```powershell
npx supabase db reset
```

**This deletes data in this local African Supabase database** and recreates it from the project's migrations and `supabase/seed.sql`. It does not target a hosted project. Use it only when you intend to discard local database changes.

## Seed contents

The seed has local-only admin, staff, doctor, and one synthetic patient demonstration account, the unchanged doctor rows, and 20 synthetic Kenyan patient identities adapted from the Xtension Labs Care Connect seed. Kenyan phone values are deterministic demo values. Amina Wanjiru's account is linked to the first synthetic patient chart so the patient portal can be previewed. Patient addresses, real email addresses, clinical history, billing, and reports are not seeded. General patient self-registration and staff-issued enrollment codes are still disabled until the enrollment flow is implemented.

All four portals use Supabase Auth. After sign-in, the account role routes to `/admin`, `/staff/reviews`, `/doctor`, or `/patient`; route guards and database row-level security enforce access.

| Role | Local email | Local password |
| --- | --- | --- |
| Admin | `admin@gurahospital.demo` | `DemoGura2026!` |
| Staff | `priya.nair@gura.example` | `gura-staff-demo` |
| Doctor | `doctor@gura.example` or `doctor2@gura.example` | `gura-demo-2026` |
| Patient demo | `amina.wanjiru@patient.example` | `GuraPatient2026!` |

These credentials are for local development only and must not be used in production. Staff review data still comes from the separate FastAPI service; the shared Supabase sign-in is exchanged server-side for a scoped API session.
