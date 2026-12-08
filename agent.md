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

## Decisions and constraints to preserve

- Keep this work on the `african-version` branch; do not rewrite published history.
- Use local Supabase for development first and plan self-hosted Supabase for production later.
- Keep the current doctor details unchanged. Use the 20 synthetic Kenyan patient records for development; do not restore the previous demo patient dataset.
- Keep one application with role-specific screens and enforce role access in both the app and database policies.
- Patient signup is intended to support both staff-created enrollment and patient self-service. A unique enrollment code will be delivered by SMS; real SMS integration is unavailable during development.
- Defer encryption of lab results and doctors' diagnosis notes until the user explicitly asks to work on that step.
- Lab, imaging, and pharmacy portals are future additions after the existing admin, doctor, staff, and patient portals are working.
- Local demo credentials and seeded data are for development only; never use them in production.

## Remaining work — Steps 2–4

### Step 2: Patient enrollment and communication simulator

- Design and implement staff-issued and patient self-service enrollment flows.
- Generate a unique, expiring enrollment code linked to the intended patient record; require that code when activating a patient portal account.
- Build the development phone simulator for SMS, phone calls, Chrome/WhatsApp, and Gmail-style communication previews so the flows can be exercised without external API credentials.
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
