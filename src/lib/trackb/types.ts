/**
 * Gura Care (Track B) shared types.
 *
 * These mirror the proposed Supabase tables in Track_B_Gura_Integration.pdf
 * (outreach_journeys, outreach_steps, outreach_messages, outreach_alerts,
 * health_camps, camp_attendees). Field names are camelCase on the client;
 * the live query layer maps snake_case rows onto these shapes. Agree any
 * change here with the backend before parallel work (build rule 11).
 */

export type Language = "en" | "sw" | "es";
export type ConsentStatus = "given" | "missing" | "withdrawn";
export type Channel = "sms" | "voice" | "email";

export type TrackbPatient = {
  id: string;
  /** Hospital reference shown in staff UI instead of repeating full details. */
  ref: string;
  displayName: string;
  /** Synthetic number only — demo never contacts real phones. */
  phone: string;
  language: Language;
  consent: ConsentStatus;
  consentAt: string | null;
};

export type JourneyType = "discharge" | "camp" | "appointment";
export type JourneyStatus = "active" | "paused" | "completed" | "stopped";

export type Journey = {
  id: string;
  patientId: string;
  appointmentId: string | null;
  campId: string | null;
  type: JourneyType;
  status: JourneyStatus;
  endedReason: string | null;
  createdAt: string;
  lastContactAt: string | null;
};

export type StepStatus = "pending" | "sent" | "skipped" | "failed";

export type JourneyStep = {
  id: string;
  journeyId: string;
  dueAt: string;
  template: TemplateKey;
  channel: Channel;
  requiresApproval: boolean;
  status: StepStatus;
  sentAt: string | null;
  note: string | null;
};

export type MessageDirection = "out" | "in";
/**
 * draft     — clinically adjacent / free-form reply waiting for staff approval
 * sent      — delivered to the simulated outbox (or the live channel later)
 * failed    — channel reported failure
 * rejected  — staff rejected a draft; never sent
 * received  — inbound patient message
 */
export type MessageStatus =
  "draft" | "sent" | "failed" | "rejected" | "received";
export type Sentiment = "positive" | "neutral" | "concern" | "emergency";
export type Intent =
  | "update"
  | "book"
  | "question"
  | "stop"
  | "concern"
  | "emergency"
  | "nurse_call";

export type OutreachMessage = {
  id: string;
  patientId: string;
  journeyId: string | null;
  direction: MessageDirection;
  channel: Channel;
  body: string;
  intent: Intent | null;
  sentiment: Sentiment | null;
  redFlag: boolean;
  status: MessageStatus;
  /** Who/what produced an outbound message. */
  author: "template" | "staff" | "ai_draft" | "patient";
  /** For drafts: why it needs a human. */
  draftReason: string | null;
  createdAt: string;
};

export type AlertSeverity = "emergency" | "high" | "medium" | "low";
export type AlertStatus = "open" | "acknowledged" | "resolved";

export type AlertNote = { by: string; at: string; body: string };

export type OutreachAlert = {
  id: string;
  patientId: string;
  journeyId: string | null;
  sourceMessageId: string | null;
  /** Plain description of what the patient reported — never a diagnosis. */
  reason: string;
  severity: AlertSeverity;
  status: AlertStatus;
  assignedTo: string | null;
  notes: AlertNote[];
  createdAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
};

export type HealthCamp = {
  id: string;
  code: string;
  name: string;
  location: string;
  heldOn: string;
  createdAt: string;
};

export type RiskFlag = {
  code: "bp" | "glucose";
  /** Always phrased as needing review, e.g. "BP above configured threshold". */
  label: string;
  reading: string;
};

export type AttendeeOutreachStatus =
  | "not_started"
  | "no_consent"
  | "reached"
  | "replied"
  | "booked"
  | "lost"
  | "declined";

export type CampAttendee = {
  id: string;
  campId: string;
  patientId: string;
  systolic: number | null;
  diastolic: number | null;
  glucose: number | null;
  riskFlags: RiskFlag[];
  outreachStatus: AttendeeOutreachStatus;
  journeyId: string | null;
  attempts: number;
  createdAt: string;
};

export type EligibleAppointment = {
  id: string;
  patientId: string;
  reason: string;
  dischargedAt: string;
};

/* ---------- Composite read models returned by queries.ts ---------- */

export type JourneyListItem = Journey & {
  patient: TrackbPatient;
  nextStep: JourneyStep | null;
  pendingDrafts: number;
};

export type JourneyDetail = {
  journey: Journey;
  patient: TrackbPatient;
  steps: JourneyStep[];
  messages: OutreachMessage[];
  alerts: OutreachAlert[];
  camp: HealthCamp | null;
};

export type OutreachDashboard = {
  kpis: {
    activeJourneys: number;
    messagesSent: number;
    patientReplies: number;
    /** 0–1: journeys with at least one reply / journeys with at least one sent message. */
    responseRate: number;
    openAlerts: number;
  };
  recentJourneys: JourneyListItem[];
  trend: { date: string; sent: number; replies: number }[];
};

export type EligibleAppointmentItem = EligibleAppointment & {
  patient: TrackbPatient;
  existingJourneyId: string | null;
};

export type AlertListItem = OutreachAlert & {
  patient: TrackbPatient;
  sourceMessage: OutreachMessage | null;
  journey: Journey | null;
};

export type CampListItem = HealthCamp & {
  attendeeCount: number;
  flaggedCount: number;
  bookedCount: number;
};

export type CampAttendeeItem = CampAttendee & { patient: TrackbPatient };

export type CampDetail = {
  camp: HealthCamp;
  attendees: CampAttendeeItem[];
};

export type CampFunnel = {
  attended: number;
  consented: number;
  reached: number;
  replied: number;
  booked: number;
  lost: number;
};

export type CallListEntry = {
  attendeeId: string;
  patient: TrackbPatient;
  riskFlags: RiskFlag[];
  attempts: number;
  lastContactAt: string | null;
  journeyId: string | null;
  outreachStatus: AttendeeOutreachStatus;
};

/* ---------- Inputs ---------- */

export type JourneyFilters = {
  status?: JourneyStatus | "all";
  type?: JourneyType | "all";
  search?: string;
};

export type CreateCampInput = {
  name: string;
  code: string;
  location: string;
  heldOn: string;
};

export type CheckInAttendeeInput = {
  displayName: string;
  phone: string;
  language: Language;
  consent: boolean;
  systolic: number | null;
  diastolic: number | null;
  glucose: number | null;
};

export type ReplyResult = {
  inbound: OutreachMessage;
  autoReply: OutreachMessage | null;
  draft: OutreachMessage | null;
  alert: OutreachAlert | null;
};

/* Template keys live here so types.ts has no runtime imports. */
export type TemplateKey =
  | "discharge_day1"
  | "discharge_day3"
  | "discharge_day7"
  | "camp_followup"
  | "camp_reminder"
  | "ack_concern"
  | "emergency"
  | "booking_confirmed"
  | "thanks_positive"
  | "stop_confirmed"
  | "voice_press1"
  | "nurse_callback";
