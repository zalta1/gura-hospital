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

`.env.local` is ignored by Git. Use only the local publishable/anon key in the browser; never put a service-role or secret key in a `VITE_` variable. Local self-signup is enabled for patient enrollment. New accounts start with the patient role and cannot read patient records until a valid one-time code links the account to a chart.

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

The seed has local-only admin, staff, doctor, and one synthetic patient demonstration account, the unchanged doctor rows, and 20 synthetic Kenyan patient identities adapted from the Xtension Labs Care Connect seed. Kenyan phone values are deterministic demo values. Amina Wanjiru's account is linked to the first synthetic patient chart so the patient portal can be previewed. Patient addresses, real email addresses, clinical history, billing, and reports are not seeded. Her synthetic national ID for local payment checks is `30000001`.

All four portals use Supabase Auth. After sign-in, the account role routes to `/admin`, `/staff/reviews`, `/doctor`, or `/patient`; route guards and database row-level security enforce access.

## Pay for a visit (local test payment)

Open `http://localhost:3001/pay-visit`. A patient must already be signed up (the phone simulator does not create patient records). Sign in, or use a one-time visit code issued from **Patient enrollment** for a registered patient, then enter the chart phone number and national ID.

Amina Wanjiru's local chart phone is `+254701007919` and the synthetic national ID is `30000001`. She signs in with that phone number and password `GuraPatient2026!`, or with a 6-digit code requested on the sign-in page. The code is sent to the phone simulator until Twilio is configured, expires in 5 minutes, and is not shown on the sign-in page. Prices are shown in KSh and GR (1 GR = 50 KSh).

Simulated payment runs only when `GURA_PAYMENT_MODE=test` is set in the server `.env` and the process is not a production build. Put that line in `.env` (Vite loads `.env` into `process.env`) and restart the dev server. Leave it unset for any real deployment. M-Pesa STK push is ready for Daraja credentials (`MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY`, `MPESA_CALLBACK_URL`) and does not mark a visit paid until Safaricom confirms. The test provider cannot mark a visit paid in production.

A successful online payment issues a short ticket such as `RA-001` and places it straight into the waiting-bay queue. The walk-in kiosk at `/booth` issues `BS-001` after the same kind of payment. Both sequences reset each day in Africa/Nairobi. The local booth device key is `gura-booth-local-demo` unless `GURA_BOOTH_DEVICE_KEY` is set. That demo key is refused when `NODE_ENV=production`.

```
npx tsx --test src/lib/payments/payment-security.test.ts
```

That test resets nothing by itself. Apply migrations first with `npx supabase db reset`, export the local URL and keys (`npx supabase status -o env`), then run the test with `GURA_PAYMENT_MODE=test`.

### Patient portal enrollment (local simulator)

1. Sign in as a local admin or staff user and open **Patient enrollment** (admin sidebar or staff review page).
2. Select an unlinked synthetic patient record, enter the Kenyan mobile number and national ID, then issue the code. Creating a replacement invalidates the earlier code; codes expire after 24 hours.
3. With `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER` set in the server-side `.env`, the system sends the code to the verified patient phone. Without those credentials, the local simulator shows the code and explicitly does not send an SMS. WhatsApp, phone call, Chrome, and Gmail remain local previews.
4. Open `http://localhost:3001/enroll` and create the patient's account with the activation code, the same phone number, and the same national ID. Email is optional; when left blank, the patient signs in with the phone number and password. If the account already exists, sign in with its email or phone and return to the enrollment page to link it.

For a local patient-flow demo, keep the staff enrollment page open, select the **SMS** tab, and copy the code from the card. The SMS tab shows the exact message text; the other tabs preview WhatsApp, a call script, a Chrome notification, and Gmail. No separate phone simulator window is needed. Since this checkout has no Twilio credentials, deliver the code to the test patient by copying it into `/enroll`. Open `/enroll` in a private browser window or sign the staff account out first, then use the same phone and ID entered on the staff page.

The activation code is stored as a SHA-256 hash. The national ID is stored separately as a salted bcrypt hash and is never returned by database queries. Issuance and activation are recorded in `audit_log`. Do not use real patient contact details or ID numbers in local demonstrations.

| Role | Local email | Local password |
| --- | --- | --- |
| Admin | `admin@gurahospital.demo` | `DemoGura2026!` |
| Staff | `priya.nair@gura.example` | `gura-staff-demo` |
| Doctor | `doctor@gura.example` or `doctor2@gura.example` | `gura-demo-2026` |
| Patient demo | `amina.wanjiru@patient.example` | `GuraPatient2026!` |

These credentials are for local development only and must not be used in production. Staff review data still comes from the separate FastAPI service; the shared Supabase sign-in is exchanged server-side for a scoped API session.
