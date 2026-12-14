# Gura Hospital African Edition - Work Log and Next Steps

## Work completed on 8 December 2026

- Confirmed the African edition is being developed on the `african-version` branch as one application with screens selected by the signed-in user's role.
- Configured an isolated local Supabase stack for African edition development. Production is planned to use self-hosted open-source Supabase later; no production deployment was made.
- Added the role access migration and local development seed setup for admin, staff, doctor, and patient accounts. The seed contains 20 synthetic Kenyan patient records, retains the existing doctor records, and links the Amina Wanjiru demo account to one seeded patient chart.
- Updated Kenyan edition labels, demo patient content, phone formatting, and local Supabase documentation. The patient records are demo data, not real patient information.
- Connected sign-in to role-based routing and added application/database access checks for the admin, staff, doctor, and patient routes. Each role is intended to see only its authorized portal.
- Added a Supabase staff-token exchange path for the separate FastAPI service. The service itself is not currently installed/running in this development environment, so staff review API behavior still needs runtime verification.
- Fixed the Supabase TypeScript definitions to preserve compatibility with existing app queries, and corrected several type and runtime configuration issues.
- Set the frontend development server to port 3001 to avoid a local port conflict. Verified the login page returns HTTP 200 and TypeScript checking completes successfully.

## Work completed on 9 December 2026

- Added one-time patient enrollment codes. Supabase stores only a SHA-256 hash, codes expire after 24 hours, replacements invalidate earlier codes, and issue/claim actions are written to the audit log.
- Added a staff/admin enrollment screen to select an unlinked patient and issue a code.
- Added a local communication preview for SMS, WhatsApp, phone calls, Chrome, and Gmail. It does not contact external services.
- Added patient account activation at `/enroll`; the activation RPC links the signed-in patient account to the intended record. New patient accounts remain unlinked and cannot read patient records until they claim a valid code.
- Added phone and national-ID checks to enrollment. Hospital staff set the Kenyan mobile number and ID when issuing a code; patients must enter the same details when activating. The ID is stored separately as a salted bcrypt hash and is not readable through the patient API.
- Made email optional for patient activation. When omitted, Supabase uses the verified Kenyan phone as the patient's sign-in identifier; the login form accepts either email or phone.
- Configured the local Supabase Auth phone provider with placeholder credentials and confirmations disabled. Verified a phone-only patient can activate and later sign in by phone/password; no phone OTP is sent by Supabase in this local flow.
- Added server-side Twilio delivery to the verified chart phone when SMS credentials are configured. The current development environment has no Twilio credentials, so it uses the local simulator and displays the code without sending an SMS.
- Enabled signup in the isolated local Supabase config and updated the Kenyan local setup guide.
- Applied both enrollment migrations to local Supabase without resetting the database. End-to-end API and headless-browser checks passed for staff/admin sign-in, code issuance, phone/ID mismatch rejection, matching-detail activation, presence of all five channel tabs, patient signup and portal redirect, RLS isolation, single-use enforcement, and role restrictions.
- TypeScript check passed. The production build remains unverified because Vite/Nitro need temporary build directories; the development server is running at `http://localhost:3001` for manual review.
- Fixed the patient portal's chart loading for newly activated accounts. The portal previously built a snapshot only for the original Amina Wanjiru demo patient, so other linked patient IDs signed in successfully but received “No chart is available for this session.” It now builds a patient-scoped synthetic profile and loads that patient's shared appointments without exposing Amina's demo chart. TypeScript checking passed, `git diff --check` passed, and `/patient` returned HTTP 200 locally. New patients can have empty clinical sections until data is added to their chart.

## Work completed on 10 December 2026

- Added the Phone Simulator as a separate Vite + React + TypeScript + Tailwind app in `phone-simulator/` (port 3002; `npm run sim:install`, `npm run sim:dev`). It shows a realistic phone with lock screen, home screen, heads-up banners, gestures, light/dark mode, and five apps: Phone, Messages, WhatsApp, Gmail, and Chrome with an internal portal router.
- The lock-screen login signs in a real activated patient against local Supabase (public key only, separate session storage) and personalises messages. A demo patient option works without Supabase.
- Messages come through a swappable `MessageTransport`: the scripted scenario engine (default), the admin bridge, and an unused real-API transport (`VITE_SIM_TRANSPORT=api`). Scenario flows follow the vault's Scenario 1 (one ticket, KES, no cash). They are labelled by scope: only the ticket SMS, the "about to be called" SMS, and the 1-hour reminder are agreed SMS; the rest are demo content.
- Replaced the text-only preview on `/staff/enrollment` with the embedded live phone plus a "Send to" channel selector. Issued simulator codes are delivered to the phone in the chosen channel and re-broadcast to open simulator tabs in the same browser. Falls back to the text preview when the simulator is not running. No database or enrollment-logic changes.
- Verified with headless Chrome: patient sign-in, every app, SMS reply branching, reschedule and payment pages, call keypad branching, lock-screen notifications, dark mode, mobile drawer, and admin code delivery (embedded phone, full tab, re-send by call). TypeScript checks and the simulator build pass.

## Work completed on 15 December 2026

- Added an admin **Registered patients** page at `/admin/patients` (menu item "Registered patients"). A patient counts as registered when `patients.profile_id` links them to a sign-in account. Of the 20 seeded patients, 4 are registered locally: Amina Wanjiru, Baraka Otieno, Fatuma Juma and Grace Wanjiku. The page shows "N of 20 patients registered", with search by name, phone or email.
- Added **Remove profile** with a confirmation dialog. It deletes only the patient's sign-in account (auth user and profile) through the admin-only server route `DELETE /api/admin/patients?id=<patientId>`. The existing `patients.profile_id ... on delete set null` foreign key keeps the patient record, appointments and clinical history. The patient goes back to unregistered and staff can issue a new enrollment code. Each removal writes `patient.account.remove` to the audit log.
- The route checks the caller's Supabase session and requires `profiles.role = 'admin'`. It refuses unknown patients, unregistered patients and records linked to non-patient accounts. No schema, migration or RLS changes were made.
- The server route needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in a git-ignored `.env`. `vite.config.ts` loads only `.env` into `process.env`; `.env.local` holds only the `VITE_` values. Values come from `npx supabase status -o env`. Restart the dev server after changing them.
- Verified against local Supabase: the admin query returns exactly the 4 registered patients, and the route rejects requests with no token, unknown patients and unregistered patients. TypeScript and lint pass. An actual removal was not exercised, to keep the 4 local accounts.

## Decisions and constraints to preserve

- Keep this work on the `african-version` branch; do not rewrite published history.
- Use local Supabase for development first and plan self-hosted Supabase for production later.
- Keep the current doctor details unchanged. Use the 20 synthetic Kenyan patient records for development; do not restore the previous demo patient dataset.
- Keep one application with role-specific screens and enforce role access in both the app and database policies.
- Patient signup supports staff-issued enrollment codes and patient self-service activation. Real SMS integration is unavailable; use only the local channel previews during development.
- Defer encryption of lab results and doctors' diagnosis notes until the user explicitly asks to work on that step.
- Lab, imaging, and pharmacy portals are future additions after the existing admin, doctor, staff, and patient portals are working.
- Local demo credentials and seeded data are for development only; never use them in production.

## Remaining work — Steps 2–4

### Step 2: Patient enrollment and communication simulator

- Test code expiry and replacement manually in the running local app; the issue/claim flow and one-time protection are already verified end to end.
- Configure Twilio credentials server-side and verify real SMS delivery to an approved test phone. Phone calls, Chrome/WhatsApp, and Gmail remain local previews.
- Later replace simulator adapters with real SMS/communication providers without changing the patient enrollment workflow.

### Step 3: Complete and verify the existing portals

- Finish the admin, doctor, staff, and patient workflows against the African edition's local Supabase data and the existing FastAPI service where required.
- Verify each role can access only its own routes and records, including direct URL access and database row-level security.
- Test patient and staff enrollment end to end using the simulator, and document local setup and demo accounts.
- Resolve the FastAPI setup/runtime dependency before considering staff reviews fully operational.

### Step 4: Add the next clinical portals and protected data

- After the existing portals are complete, add lab, imaging, and pharmacy workflows as separate role-specific screens in the same application.
- Plan and implement the requested protection for lab results and doctors' diagnosis notes before exposing those records in the new workflows. Confirm the design with the user before changing that deferred area.
- Add schema, policies, auditability, and tests for each new portal in incremental migrations so local development data and existing portals remain usable.

## Current local development notes

- Frontend: `http://localhost:3001`
- Local Supabase ports and startup/reset instructions: [docs/kenya-local-supabase.md](docs/kenya-local-supabase.md)
- The local FastAPI service is not currently available; staff review API flows need a configured backend before they can be fully exercised.
