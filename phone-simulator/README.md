# Gura Phone Simulator

A browser phone that shows what a registered Gura Hospital patient receives: SMS, WhatsApp, Gmail, calls, and portal pages in Chrome. A control panel plays scripted demo flows. Everything is mocked and nothing contacts an external service.

## Run it

From the repository root:

```powershell
npm run sim:install   # first time only
npm run supabase:start  # the lock-screen login uses local Supabase
npm run dev           # main app on http://localhost:3001 (for the admin page)
npm run sim:dev       # simulator on http://localhost:3002
```

The simulator reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the main app's `.env.local` (`envDir: ".."`), so the two apps share the same local stack. Only the public key is used in the browser.

## Use it

- **Lock screen:** tap **Log in as patient** and sign in with an activated patient account (phone or email). The phone shows that patient's name and next appointment. **Continue with demo patient** works without Supabase.
- **Scenarios** (right panel): pick a flow and press play. Use 1×/2×/5× for speed, and pause, step (runs to the next message), or stop. When a flow waits for the patient, the panel shows what it expects and offers quick replies.
- **Branching:** reply `1` or `2` to the SMS reminder, press keypad digits during a call, pay on the payment page, pick a slot on the reschedule page, or rate the visit. The engine reacts to each.
- **Send now:** delivers a one-off SMS, WhatsApp message, email, or call.
- **Gestures:** swipe up on the home bar to go home. A long swipe (or double-click) opens recent apps. Swipe right from the left edge to go back. Tapping a notification opens the right app at the right item.
- **Mobile browser:** the phone fills the screen, and **Demo controls** opens a slide-up drawer.

Scenario badges show scope against the system design notes. **Agreed SMS** covers the ticket number, the "about to be called" notice, and the reminder 1 hour before. **Demo only** marks showcase content that hasn't been agreed yet.

## Admin enrollment page

`/staff/enrollment` in the main app embeds this phone (`/embed`). The **Send to** selector opens the matching app on the phone. When a code is issued without an SMS provider, it's delivered to the phone through the selected channel and re-broadcast to any open full-simulator tab in the **same browser profile** (a private window can't receive it). If the simulator isn't running, the page falls back to the text preview. Set `VITE_PHONE_SIMULATOR_URL` in the main app if the simulator runs somewhere other than `http://localhost:3002`. Allowed admin origins default to `http://localhost:3001` and `http://127.0.0.1:3001`; add more with `VITE_SIM_ADMIN_ORIGINS` (comma-separated).

## Architecture: swapping in the real API

```
src/core/types.ts        SimEvent / ClientReply: the contract
src/core/transport/      MessageTransport interface + implementations
  scripted.ts            local scenario engine (default)
  bridge.ts              admin page postMessage + BroadcastChannel
  api.ts                 real API (SSE in, POST replies out), unused until configured
src/core/engine.ts       scenario runner: timing, typing, wait-for-reply branching
src/core/store.tsx       phone state (reducer) + runtime wiring
src/scenarios/           demo content (KES, ticket GH-2026-0142, synthetic data)
src/os/, src/apps/       phone OS and the five apps
src/panel/               control panel and event log
```

The UI only reads the store, and the store only talks to a `MessageTransport`. To use the real communications API, implement its contract in `src/core/transport/api.ts` (documented in that file) and set:

```
VITE_SIM_TRANSPORT=api
VITE_SIM_API_URL=https://<api-host>
```

The bridge stays active in both modes. In API mode the scenario panel no longer drives the phone, because events come from the API.
