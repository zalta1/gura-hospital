/**
 * Gura Care query layer — the ONLY data entry point for Gura Care UI.
 *
 * Demo mode (VITE_PORTAL_LOCAL_DEMO=true) → local-store.ts.
 * Live mode → the agreed backend. The Track B Supabase tables and
 * /api/trackb/* server routes are not in the repo yet and the team still has
 * to confirm the backend (Supabase vs FastAPI, see the build-structure PDF).
 * Until then live mode fails with a clear message instead of guessing at
 * response fields. Replace `live()` per function once the contract is agreed;
 * UI components do not change.
 */
import { isLocalPortalDemo } from "@/lib/portal/local-demo";
import * as local from "@/lib/trackb/local-store";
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

export const LIVE_NOT_CONNECTED =
  "Gura Care live data is not connected yet. Run the portal in local demo mode (VITE_PORTAL_LOCAL_DEMO=true) until the Track B backend contract is agreed.";

function live(): never {
  throw new Error(LIVE_NOT_CONNECTED);
}

export function isTrackbDemo() {
  return isLocalPortalDemo();
}

const demo = () => isLocalPortalDemo();

/* Dashboard + journeys */
export const getOutreachDashboard = (): Promise<OutreachDashboard> =>
  demo() ? local.getOutreachDashboard() : live();
export const listJourneys = (
  filters?: JourneyFilters,
): Promise<JourneyListItem[]> =>
  demo() ? local.listJourneys(filters) : live();
export const getJourney = (journeyId: string): Promise<JourneyDetail | null> =>
  demo() ? local.getJourney(journeyId) : live();
export const listEligibleAppointments = (): Promise<
  EligibleAppointmentItem[]
> => (demo() ? local.listEligibleAppointments() : live());
export const startDischargeJourney = (
  appointmentId: string,
): Promise<Journey> =>
  demo() ? local.startDischargeJourney(appointmentId) : live();
export const sendStaffMessage = (
  journeyId: string,
  body: string,
): Promise<OutreachMessage> =>
  demo() ? local.sendStaffMessage(journeyId, body) : live();
export const approveDraft = (
  messageId: string,
  editedBody: string,
): Promise<OutreachMessage> =>
  demo() ? local.approveDraft(messageId, editedBody) : live();
export const rejectDraft = (messageId: string): Promise<void> =>
  demo() ? local.rejectDraft(messageId) : live();
export const pauseJourney = (journeyId: string): Promise<void> =>
  demo() ? local.pauseJourney(journeyId) : live();
export const resumeJourney = (journeyId: string): Promise<void> =>
  demo() ? local.resumeJourney(journeyId) : live();
export const stopJourney = (
  journeyId: string,
  reason: string,
): Promise<void> => (demo() ? local.stopJourney(journeyId, reason) : live());

/* Alerts */
export const listAlerts = (): Promise<AlertListItem[]> =>
  demo() ? local.listAlerts() : live();
export const acknowledgeAlert = (alertId: string, by: string): Promise<void> =>
  demo() ? local.acknowledgeAlert(alertId, by) : live();
export const assignAlert = (
  alertId: string,
  assignee: string,
): Promise<void> => (demo() ? local.assignAlert(alertId, assignee) : live());
export const addAlertNote = (
  alertId: string,
  body: string,
  by: string,
): Promise<void> => (demo() ? local.addAlertNote(alertId, body, by) : live());
export const resolveAlert = (alertId: string, by: string): Promise<void> =>
  demo() ? local.resolveAlert(alertId, by) : live();

/* Camps */
export const listCamps = (): Promise<CampListItem[]> =>
  demo() ? local.listCamps() : live();
export const getCamp = (campId: string): Promise<CampDetail | null> =>
  demo() ? local.getCamp(campId) : live();
export const createCamp = (data: CreateCampInput): Promise<HealthCamp> =>
  demo() ? local.createCamp(data) : live();
export const checkInAttendee = (
  campId: string,
  data: CheckInAttendeeInput,
): Promise<CampAttendee> =>
  demo() ? local.checkInAttendee(campId, data) : live();
export const startCampOutreach = (
  campId: string,
): Promise<{ started: number; skippedNoConsent: number }> =>
  demo() ? local.startCampOutreach(campId) : live();
export const getCampFunnel = (campId: string): Promise<CampFunnel> =>
  demo() ? local.getCampFunnel(campId) : live();
export const getCampCallList = (campId: string): Promise<CallListEntry[]> =>
  demo() ? local.getCampCallList(campId) : live();
export const recordCallOutcome = (
  attendeeId: string,
  outcome: "no_answer" | "booked" | "declined",
  by: string,
): Promise<void> =>
  demo() ? local.recordCallOutcome(attendeeId, outcome, by) : live();

/* Simulated channel (demo only — live replies arrive via the inbound webhook) */
export const receiveInboundReply = (
  journeyId: string,
  body: string,
  channel?: Channel,
): Promise<ReplyResult> =>
  demo() ? local.receiveInboundReply(journeyId, body, channel) : live();
export const pressKeypad = (
  journeyId: string,
  digit: string,
): Promise<ReplyResult> =>
  demo() ? local.pressKeypad(journeyId, digit) : live();
export const sendNextStepNow = (
  journeyId: string,
): Promise<JourneyStep | null> =>
  demo() ? local.sendNextStepNow(journeyId) : live();
export const runDueSteps = (): Promise<number> =>
  demo() ? local.runDueSteps() : live();
export const resetDemo = (): Promise<void> =>
  demo() ? local.resetDemo() : live();
