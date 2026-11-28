/**
 * Gura Care query layer — the ONLY data entry point for Gura Care UI.
 *
 * Demo mode (VITE_PORTAL_LOCAL_DEMO=true) → local-store.ts (unchanged).
 * Live mode → FastAPI `/trackb/*` (backend/app/api/routes/trackb.py) via
 * apiFetch (base VITE_API_URL, default /api). Responses are camelCase and
 * match types.ts, so UI components do not change.
 *
 * Auth: /trackb requires a FastAPI staff/physician/admin bearer token. The
 * admin portal signs in with Supabase, so if no FastAPI token is stored we
 * fall back to the dev-only `/auth/demo-login` staff persona (403 outside
 * local/dev — then sign in to the FastAPI API first). The `by` arguments are
 * ignored in live mode: the server records the authenticated user instead.
 */
import {
  apiFetch,
  getStoredToken,
  storeAuth,
  type AuthSession,
} from "@/lib/api";
import { isLocalPortalDemo } from "@/lib/portal/local-demo";
import * as local from "@/lib/trackb/local-store";
import { TRACKB_CHANGE_EVENT } from "@/lib/trackb/local-store";
import type {
  AlertListItem,
  CallListEntry,
  CampAttendee,
  CampDetail,
  CampFunnel,
  CampListItem,
  Channel,
  CheckInAttendeeInput,
  CreateCampInput,
  EligibleAppointmentItem,
  HealthCamp,
  Journey,
  JourneyDetail,
  JourneyFilters,
  JourneyListItem,
  JourneyStep,
  OutreachDashboard,
  OutreachMessage,
  ReplyResult,
} from "@/lib/trackb/types";

export { TRACKB_CHANGE_EVENT, TrackbError } from "@/lib/trackb/local-store";

/** Kept for existing imports; live mode now calls FastAPI instead of throwing. */
export const LIVE_NOT_CONNECTED =
  "Gura Care live data is not connected. Start the FastAPI backend (backend/, uvicorn app.main:app) or run the portal in local demo mode (VITE_PORTAL_LOCAL_DEMO=true).";

export function isTrackbDemo() {
  return isLocalPortalDemo();
}

const demo = () => isLocalPortalDemo();

let tokenPromise: Promise<void> | null = null;

async function ensureToken(force = false) {
  if (!force && getStoredToken()) return;
  tokenPromise ??= apiFetch<AuthSession>("/auth/demo-login", {
    method: "POST",
    body: JSON.stringify({ persona: "staff" }),
  })
    .then((session) => storeAuth(session))
    .finally(() => {
      tokenPromise = null;
    });
  await tokenPromise;
}

/** apiFetch against /trackb with a staff token; one retry on an expired token. */
async function tb<T>(path: string, init: RequestInit = {}): Promise<T> {
  await ensureToken();
  const run = () => apiFetch<T>(`/trackb${path}`, init);
  try {
    return await run();
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (!/not authenticated|invalid token|expired|signature/i.test(msg))
      throw e;
    await ensureToken(true);
    return run();
  }
}

/** POST, then tell useTrackbLiveRefresh to refetch every Gura Care query. */
async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await tb<T>(path, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(TRACKB_CHANGE_EVENT));
  return res;
}

/** GET that maps a 404 onto null (matches the demo store's "not found"). */
async function getOrNull<T>(path: string): Promise<T | null> {
  try {
    return await tb<T>(path);
  } catch (e) {
    if (e instanceof Error && /not found/i.test(e.message)) return null;
    throw e;
  }
}

const enc = encodeURIComponent;

/* Dashboard + journeys */
export const getOutreachDashboard = (): Promise<OutreachDashboard> =>
  demo() ? local.getOutreachDashboard() : tb("/dashboard");
export const listJourneys = (
  filters?: JourneyFilters,
): Promise<JourneyListItem[]> => {
  if (demo()) return local.listJourneys(filters);
  const qs = new URLSearchParams();
  if (filters?.status) qs.set("status", filters.status);
  if (filters?.type) qs.set("type", filters.type);
  if (filters?.search) qs.set("search", filters.search);
  const q = qs.toString();
  return tb(`/journeys${q ? `?${q}` : ""}`);
};
export const getJourney = (journeyId: string): Promise<JourneyDetail | null> =>
  demo()
    ? local.getJourney(journeyId)
    : getOrNull(`/journeys/${enc(journeyId)}`);
export const listEligibleAppointments = (): Promise<
  EligibleAppointmentItem[]
> => (demo() ? local.listEligibleAppointments() : tb("/appointments/eligible"));
export const startDischargeJourney = (
  appointmentId: string,
): Promise<Journey> =>
  demo()
    ? local.startDischargeJourney(appointmentId)
    : post(`/appointments/${enc(appointmentId)}/start-journey`);
export const sendStaffMessage = (
  journeyId: string,
  body: string,
): Promise<OutreachMessage> =>
  demo()
    ? local.sendStaffMessage(journeyId, body)
    : post(`/journeys/${enc(journeyId)}/messages`, { body });
export const approveDraft = (
  messageId: string,
  editedBody: string,
): Promise<OutreachMessage> =>
  demo()
    ? local.approveDraft(messageId, editedBody)
    : post(`/messages/${enc(messageId)}/approve`, { body: editedBody });
export const rejectDraft = async (messageId: string): Promise<void> => {
  if (demo()) return local.rejectDraft(messageId);
  await post(`/messages/${enc(messageId)}/reject`);
};
export const pauseJourney = async (journeyId: string): Promise<void> => {
  if (demo()) return local.pauseJourney(journeyId);
  await post(`/journeys/${enc(journeyId)}/pause`);
};
export const resumeJourney = async (journeyId: string): Promise<void> => {
  if (demo()) return local.resumeJourney(journeyId);
  await post(`/journeys/${enc(journeyId)}/resume`);
};
export const stopJourney = async (
  journeyId: string,
  reason: string,
): Promise<void> => {
  if (demo()) return local.stopJourney(journeyId, reason);
  await post(`/journeys/${enc(journeyId)}/stop`, { reason });
};

/* Alerts */
export const listAlerts = (): Promise<AlertListItem[]> =>
  demo() ? local.listAlerts() : tb("/alerts");
export const acknowledgeAlert = async (
  alertId: string,
  by: string,
): Promise<void> => {
  if (demo()) return local.acknowledgeAlert(alertId, by);
  await post(`/alerts/${enc(alertId)}/acknowledge`);
};
export const assignAlert = async (
  alertId: string,
  assignee: string,
): Promise<void> => {
  if (demo()) return local.assignAlert(alertId, assignee);
  await post(`/alerts/${enc(alertId)}/assign`, { assignee });
};
export const addAlertNote = async (
  alertId: string,
  body: string,
  by: string,
): Promise<void> => {
  if (demo()) return local.addAlertNote(alertId, body, by);
  await post(`/alerts/${enc(alertId)}/notes`, { body });
};
export const resolveAlert = async (
  alertId: string,
  by: string,
): Promise<void> => {
  if (demo()) return local.resolveAlert(alertId, by);
  await post(`/alerts/${enc(alertId)}/resolve`);
};

/* Camps */
export const listCamps = (): Promise<CampListItem[]> =>
  demo() ? local.listCamps() : tb("/camps");
export const getCamp = (campId: string): Promise<CampDetail | null> =>
  demo() ? local.getCamp(campId) : getOrNull(`/camps/${enc(campId)}`);
export const createCamp = (data: CreateCampInput): Promise<HealthCamp> =>
  demo() ? local.createCamp(data) : post("/camps", data);
export const checkInAttendee = (
  campId: string,
  data: CheckInAttendeeInput,
): Promise<CampAttendee> =>
  demo()
    ? local.checkInAttendee(campId, data)
    : post(`/camps/${enc(campId)}/attendees`, data);
export const startCampOutreach = (
  campId: string,
): Promise<{ started: number; skippedNoConsent: number }> =>
  demo()
    ? local.startCampOutreach(campId)
    : post(`/camps/${enc(campId)}/start-outreach`);
export const getCampFunnel = (campId: string): Promise<CampFunnel> =>
  demo() ? local.getCampFunnel(campId) : tb(`/camps/${enc(campId)}/funnel`);
export const getCampCallList = (campId: string): Promise<CallListEntry[]> =>
  demo()
    ? local.getCampCallList(campId)
    : tb(`/camps/${enc(campId)}/call-list`);
export const recordCallOutcome = async (
  attendeeId: string,
  outcome: "no_answer" | "booked" | "declined",
  by: string,
): Promise<void> => {
  if (demo()) return local.recordCallOutcome(attendeeId, outcome, by);
  await post(`/attendees/${enc(attendeeId)}/call-outcome`, { outcome });
};

/* Simulated channel (live: /trackb/simulator/* stands in for the inbound webhook) */
export const receiveInboundReply = (
  journeyId: string,
  body: string,
  channel?: Channel,
): Promise<ReplyResult> =>
  demo()
    ? local.receiveInboundReply(journeyId, body, channel)
    : post(`/simulator/journeys/${enc(journeyId)}/reply`, {
        body,
        channel: channel ?? "sms",
      });
export const pressKeypad = (
  journeyId: string,
  digit: string,
): Promise<ReplyResult> =>
  demo()
    ? local.pressKeypad(journeyId, digit)
    : post(`/simulator/journeys/${enc(journeyId)}/keypad`, { digit });
export const sendNextStepNow = (
  journeyId: string,
): Promise<JourneyStep | null> =>
  demo()
    ? local.sendNextStepNow(journeyId)
    : post(`/simulator/journeys/${enc(journeyId)}/send-next`);
export const runDueSteps = async (): Promise<number> => {
  if (demo()) return local.runDueSteps();
  const res = await post<{ sent: number }>("/simulator/run-due");
  return res.sent;
};
export const resetDemo = async (): Promise<void> => {
  if (demo()) return local.resetDemo();
  await post("/reset-demo");
};
