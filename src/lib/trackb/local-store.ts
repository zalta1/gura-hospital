/**
 * Gura Care demo-mode store (VITE_PORTAL_LOCAL_DEMO=true).
 *
 * In-memory + localStorage implementation of every queries.ts function, seeded
 * from src/mocks/trackb/*.json. Nothing here sends a real SMS, call or email:
 * "sent" means written to the simulated outbox shown in /admin/simulator.
 *
 * Mock timestamps use relative tokens ("@-26h", "@+2h", "@-30m", "@-3d")
 * resolved against the time the store is first seeded, so the demo always
 * looks current.
 */
import patientsJson from "@/mocks/trackb/patients.json";
import appointmentsJson from "@/mocks/trackb/appointments.json";
import journeysJson from "@/mocks/trackb/journeys.json";
import messagesJson from "@/mocks/trackb/messages.json";
import alertsJson from "@/mocks/trackb/alerts.json";
import campsJson from "@/mocks/trackb/camps.json";
import attendeesJson from "@/mocks/trackb/attendees.json";
import dashboardJson from "@/mocks/trackb/dashboard.json";
import { classifyReply } from "@/lib/trackb/reply-rules";
import { evaluateRiskFlags } from "@/lib/trackb/risk-rules";
import {
  TRACKB_CONFIG,
  renderDraftHolding,
  renderTemplate,
} from "@/lib/trackb/templates";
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
  EligibleAppointment,
  EligibleAppointmentItem,
  HealthCamp,
  Journey,
  JourneyDetail,
  JourneyFilters,
  JourneyListItem,
  JourneyStep,
  OutreachAlert,
  OutreachDashboard,
  OutreachMessage,
  ReplyResult,
  TemplateKey,
  TrackbPatient,
} from "@/lib/trackb/types";

export class TrackbError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrackbError";
  }
}

type Store = {
  version: 1;
  patients: TrackbPatient[];
  appointments: EligibleAppointment[];
  journeys: Journey[];
  steps: JourneyStep[];
  messages: OutreachMessage[];
  alerts: OutreachAlert[];
  camps: HealthCamp[];
  attendees: CampAttendee[];
};

const STORAGE_KEY = "gura_trackb_store_v1";
export const TRACKB_CHANGE_EVENT = "gura-trackb-change";

type ScheduleEntry = {
  template: TemplateKey;
  channel: Channel;
  offsetHours: number;
};
const SCHEDULES = dashboardJson.scheduleOffsetsHours as unknown as Record<
  "discharge" | "camp",
  ScheduleEntry[]
>;

/* ------------------------------------------------------------------ */
/* Seeding                                                             */
/* ------------------------------------------------------------------ */

function resolveRelative(value: unknown, now: number): unknown {
  if (typeof value === "string") {
    const m = /^@([+-]\d+)([mhd])$/.exec(value);
    if (!m) return value;
    const n = Number(m[1]);
    const unit = m[2] === "m" ? 60_000 : m[2] === "h" ? 3_600_000 : 86_400_000;
    return new Date(now + n * unit).toISOString();
  }
  if (Array.isArray(value)) return value.map((v) => resolveRelative(v, now));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value))
      out[k] = resolveRelative(v, now);
    return out;
  }
  return value;
}

type RawMessage = Omit<OutreachMessage, "body"> & {
  body: string | null;
  template: TemplateKey | null;
};
type RawAttendee = Omit<CampAttendee, "riskFlags">;

function seed(): Store {
  const now = Date.now();
  const r = <T>(v: unknown) => resolveRelative(v, now) as T;
  const patients = r<TrackbPatient[]>(patientsJson);
  const journeysRaw = r<{ journeys: Journey[]; steps: JourneyStep[] }>(
    journeysJson,
  );
  const camps = r<HealthCamp[]>(campsJson);
  const byPatient = new Map(patients.map((p) => [p.id, p]));
  const byCamp = new Map(camps.map((c) => [c.id, c]));
  const journeyCamp = new Map(
    journeysRaw.journeys.map((j) => [j.id, j.campId]),
  );

  const messages = r<RawMessage[]>(messagesJson).map(
    ({ template, ...m }): OutreachMessage => {
      let body = m.body ?? "";
      const patient = byPatient.get(m.patientId);
      if (template && patient) {
        const campId = m.journeyId ? journeyCamp.get(m.journeyId) : null;
        const camp = campId ? byCamp.get(campId) : undefined;
        body = renderTemplate(template, patient.language, {
          name: patient.displayName,
          camp: camp?.name ?? "",
        });
      }
      return { ...m, body };
    },
  );

  const attendees = r<RawAttendee[]>(attendeesJson).map((a): CampAttendee => ({
    ...a,
    riskFlags: evaluateRiskFlags(a),
  }));

  return {
    version: 1,
    patients,
    appointments: r<EligibleAppointment[]>(appointmentsJson),
    journeys: journeysRaw.journeys,
    steps: journeysRaw.steps,
    messages,
    alerts: r<OutreachAlert[]>(alertsJson),
    camps,
    attendees,
  };
}

let memory: Store | null = null;

// Another tab (e.g. the simulator) changed the store: drop the cached copy.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY) memory = null;
  });
}

function read(): Store {
  if (typeof window === "undefined") return seed();
  if (memory) return memory;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Store;
      if (parsed.version === 1) {
        memory = parsed;
        return parsed;
      }
    }
  } catch {
    /* fall through to a fresh seed */
  }
  memory = seed();
  persist(memory);
  return memory;
}

function persist(store: Store) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

function commit(store: Store) {
  memory = store;
  persist(store);
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(TRACKB_CHANGE_EVENT));
}

/** Restore the original synthetic data set (simulator "Reset demo"). */
export async function resetDemo() {
  commit(seed());
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function newId(prefix: string) {
  return `tb-${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const nowIso = () => new Date().toISOString();

function must<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null)
    throw new TrackbError(`${what} not found`);
  return value;
}

function patientOf(s: Store, id: string) {
  return must(
    s.patients.find((p) => p.id === id),
    "Patient",
  );
}

function journeyOf(s: Store, id: string) {
  return must(
    s.journeys.find((j) => j.id === id),
    "Journey",
  );
}

function campNameFor(s: Store, journey: Journey) {
  return journey.campId
    ? (s.camps.find((c) => c.id === journey.campId)?.name ?? "")
    : "";
}

function attendeeForJourney(s: Store, journeyId: string) {
  return s.attendees.find((a) => a.journeyId === journeyId) ?? null;
}

function nextPendingStep(s: Store, journeyId: string) {
  return (
    s.steps
      .filter((st) => st.journeyId === journeyId && st.status === "pending")
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0] ?? null
  );
}

function toListItem(s: Store, j: Journey): JourneyListItem {
  return {
    ...j,
    patient: patientOf(s, j.patientId),
    nextStep: nextPendingStep(s, j.id),
    pendingDrafts: s.messages.filter(
      (m) => m.journeyId === j.id && m.status === "draft",
    ).length,
  };
}

function pushMessage(
  s: Store,
  m: Omit<OutreachMessage, "id" | "createdAt">,
): OutreachMessage {
  const msg: OutreachMessage = { ...m, id: newId("msg"), createdAt: nowIso() };
  s.messages.push(msg);
  return msg;
}

function sendTemplate(
  s: Store,
  journey: Journey,
  template: TemplateKey,
  channel: Channel = "sms",
) {
  const patient = patientOf(s, journey.patientId);
  const body = renderTemplate(template, patient.language, {
    name: patient.displayName,
    camp: campNameFor(s, journey),
  });
  journey.lastContactAt = nowIso();
  return pushMessage(s, {
    patientId: patient.id,
    journeyId: journey.id,
    direction: "out",
    channel,
    body,
    intent: null,
    sentiment: null,
    redFlag: false,
    status: "sent",
    author: "template",
    draftReason: null,
  });
}

function skipPendingSteps(s: Store, journeyId: string, note: string) {
  for (const st of s.steps) {
    if (st.journeyId === journeyId && st.status === "pending") {
      st.status = "skipped";
      st.note = note;
    }
  }
}

function assertCanContact(patient: TrackbPatient) {
  if (patient.consent !== "given") {
    throw new TrackbError(
      patient.consent === "withdrawn"
        ? "This patient has withdrawn contact consent. Messages are blocked."
        : "No contact consent on file. Record consent before any outreach.",
    );
  }
}

/** Send one scheduled step through the simulated channel. */
function deliverStep(s: Store, step: JourneyStep) {
  const journey = journeyOf(s, step.journeyId);
  const patient = patientOf(s, journey.patientId);
  if (patient.consent !== "given") {
    step.status = "skipped";
    step.note = "No contact consent";
    return;
  }
  sendTemplate(s, journey, step.template, step.channel);
  step.status = "sent";
  step.sentAt = nowIso();
  const attendee = attendeeForJourney(s, journey.id);
  if (attendee) {
    attendee.attempts += 1;
    if (attendee.outreachStatus === "not_started")
      attendee.outreachStatus = "reached";
  }
}

/** Close a journey once nothing is left to send. */
function finishIfDone(s: Store, journey: Journey) {
  if (journey.status !== "active") return;
  if (nextPendingStep(s, journey.id)) return;
  const replied = s.messages.some(
    (m) => m.journeyId === journey.id && m.direction === "in",
  );
  journey.status = "completed";
  journey.endedReason = replied
    ? "All scheduled steps sent"
    : "No response after final reminder";
  const attendee = attendeeForJourney(s, journey.id);
  if (attendee && !replied && attendee.outreachStatus === "reached")
    attendee.outreachStatus = "lost";
}

function createJourneyWithSteps(
  s: Store,
  input: {
    patientId: string;
    type: "discharge" | "camp";
    appointmentId: string | null;
    campId: string | null;
  },
  beforeFirstSend?: (journey: Journey) => void,
) {
  const created = nowIso();
  const journey: Journey = {
    id: newId("jrn"),
    patientId: input.patientId,
    appointmentId: input.appointmentId,
    campId: input.campId,
    type: input.type,
    status: "active",
    endedReason: null,
    createdAt: created,
    lastContactAt: null,
  };
  s.journeys.push(journey);
  const start = Date.now();
  const steps = SCHEDULES[input.type].map((e): JourneyStep => ({
    id: newId("stp"),
    journeyId: journey.id,
    dueAt: new Date(start + e.offsetHours * 3_600_000).toISOString(),
    template: e.template,
    channel: e.channel,
    requiresApproval: false,
    status: "pending",
    sentAt: null,
    note: null,
  }));
  s.steps.push(...steps);
  beforeFirstSend?.(journey);
  // The first step is due immediately — send it now through the simulated outbox.
  const first = steps[0];
  if (first) deliverStep(s, first);
  return journey;
}

/* ------------------------------------------------------------------ */
/* Dashboard + journeys                                                */
/* ------------------------------------------------------------------ */

export async function getOutreachDashboard(): Promise<OutreachDashboard> {
  const s = read();
  const sentByJourney = new Set<string>();
  const repliedByJourney = new Set<string>();
  let messagesSent = 0;
  let patientReplies = 0;
  for (const m of s.messages) {
    if (m.direction === "out" && m.status === "sent") {
      messagesSent += 1;
      if (m.journeyId) sentByJourney.add(m.journeyId);
    }
    if (m.direction === "in") {
      patientReplies += 1;
      if (m.journeyId) repliedByJourney.add(m.journeyId);
    }
  }
  const days = dashboardJson.trendDays;
  const trend: OutreachDashboard["trend"] = [];
  // Bucket by the staff member's local calendar day (not UTC).
  const dayKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - i,
    );
    trend.push({ date: dayKey(d), sent: 0, replies: 0 });
  }
  const trendIndex = new Map(trend.map((t) => [t.date, t]));
  for (const m of s.messages) {
    const bucket = trendIndex.get(dayKey(new Date(m.createdAt)));
    if (!bucket) continue;
    if (m.direction === "out" && m.status === "sent") bucket.sent += 1;
    if (m.direction === "in") bucket.replies += 1;
  }
  return {
    kpis: {
      activeJourneys: s.journeys.filter((j) => j.status === "active").length,
      messagesSent,
      patientReplies,
      responseRate:
        sentByJourney.size === 0
          ? 0
          : repliedByJourney.size / sentByJourney.size,
      openAlerts: s.alerts.filter((a) => a.status !== "resolved").length,
    },
    recentJourneys: [...s.journeys]
      .sort((a, b) =>
        (b.lastContactAt ?? b.createdAt).localeCompare(
          a.lastContactAt ?? a.createdAt,
        ),
      )
      .slice(0, 6)
      .map((j) => toListItem(s, j)),
    trend,
  };
}

export async function listJourneys(
  filters: JourneyFilters = {},
): Promise<JourneyListItem[]> {
  const s = read();
  const needle = filters.search?.trim().toLowerCase() ?? "";
  return s.journeys
    .filter(
      (j) =>
        !filters.status ||
        filters.status === "all" ||
        j.status === filters.status,
    )
    .filter(
      (j) => !filters.type || filters.type === "all" || j.type === filters.type,
    )
    .map((j) => toListItem(s, j))
    .filter(
      (j) =>
        !needle ||
        j.patient.ref.toLowerCase().includes(needle) ||
        j.patient.displayName.toLowerCase().includes(needle),
    )
    .sort((a, b) =>
      (b.lastContactAt ?? b.createdAt).localeCompare(
        a.lastContactAt ?? a.createdAt,
      ),
    );
}

export async function getJourney(
  journeyId: string,
): Promise<JourneyDetail | null> {
  const s = read();
  const journey = s.journeys.find((j) => j.id === journeyId);
  if (!journey) return null;
  return {
    journey,
    patient: patientOf(s, journey.patientId),
    steps: s.steps
      .filter((st) => st.journeyId === journeyId)
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt)),
    messages: s.messages
      .filter((m) => m.journeyId === journeyId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    alerts: s.alerts.filter((a) => a.journeyId === journeyId),
    camp: journey.campId
      ? (s.camps.find((c) => c.id === journey.campId) ?? null)
      : null,
  };
}

export async function listEligibleAppointments(): Promise<
  EligibleAppointmentItem[]
> {
  const s = read();
  return s.appointments
    .map((a) => ({
      ...a,
      patient: patientOf(s, a.patientId),
      existingJourneyId:
        s.journeys.find((j) => j.appointmentId === a.id)?.id ?? null,
    }))
    .sort((a, b) => b.dischargedAt.localeCompare(a.dischargedAt));
}

export async function startDischargeJourney(
  appointmentId: string,
): Promise<Journey> {
  const s = read();
  const appt = must(
    s.appointments.find((a) => a.id === appointmentId),
    "Appointment",
  );
  if (s.journeys.some((j) => j.appointmentId === appointmentId)) {
    throw new TrackbError(
      "A follow-up journey already exists for this discharge.",
    );
  }
  assertCanContact(patientOf(s, appt.patientId));
  const journey = createJourneyWithSteps(s, {
    patientId: appt.patientId,
    type: "discharge",
    appointmentId,
    campId: null,
  });
  commit(s);
  return journey;
}

export async function sendStaffMessage(
  journeyId: string,
  body: string,
): Promise<OutreachMessage> {
  const text = body.trim();
  if (!text) throw new TrackbError("Message is empty.");
  const s = read();
  const journey = journeyOf(s, journeyId);
  const patient = patientOf(s, journey.patientId);
  assertCanContact(patient);
  if (journey.status === "stopped")
    throw new TrackbError("This journey is stopped. Messages are blocked.");
  journey.lastContactAt = nowIso();
  const msg = pushMessage(s, {
    patientId: patient.id,
    journeyId,
    direction: "out",
    channel: "sms",
    body: text,
    intent: null,
    sentiment: null,
    redFlag: false,
    status: "sent",
    author: "staff",
    draftReason: null,
  });
  commit(s);
  return msg;
}

export async function approveDraft(
  messageId: string,
  editedBody: string,
): Promise<OutreachMessage> {
  const s = read();
  const msg = must(
    s.messages.find((m) => m.id === messageId),
    "Draft",
  );
  if (msg.status !== "draft")
    throw new TrackbError("This draft has already been handled.");
  const patient = patientOf(s, msg.patientId);
  assertCanContact(patient);
  const text = editedBody.trim();
  if (!text) throw new TrackbError("Draft is empty.");
  msg.body = text;
  msg.status = "sent";
  msg.createdAt = nowIso();
  if (msg.journeyId) journeyOf(s, msg.journeyId).lastContactAt = msg.createdAt;
  commit(s);
  return msg;
}

export async function rejectDraft(messageId: string): Promise<void> {
  const s = read();
  const msg = must(
    s.messages.find((m) => m.id === messageId),
    "Draft",
  );
  if (msg.status !== "draft")
    throw new TrackbError("This draft has already been handled.");
  msg.status = "rejected";
  commit(s);
}

export async function pauseJourney(journeyId: string): Promise<void> {
  const s = read();
  const j = journeyOf(s, journeyId);
  if (j.status !== "active")
    throw new TrackbError("Only active journeys can be paused.");
  j.status = "paused";
  j.endedReason = "Paused by staff";
  commit(s);
}

export async function resumeJourney(journeyId: string): Promise<void> {
  const s = read();
  const j = journeyOf(s, journeyId);
  if (j.status !== "paused")
    throw new TrackbError("Only paused journeys can be resumed.");
  assertCanContact(patientOf(s, j.patientId));
  j.status = "active";
  j.endedReason = null;
  commit(s);
}

export async function stopJourney(
  journeyId: string,
  reason: string,
): Promise<void> {
  const s = read();
  const j = journeyOf(s, journeyId);
  if (j.status === "stopped" || j.status === "completed")
    throw new TrackbError("This journey has already ended.");
  j.status = "stopped";
  j.endedReason = reason.trim() || "Stopped by staff";
  skipPendingSteps(s, j.id, "Journey stopped by staff");
  commit(s);
}

/* ------------------------------------------------------------------ */
/* Simulated channel: scheduler tick + inbound replies                 */
/* ------------------------------------------------------------------ */

/** Send the next pending step now, regardless of due time (demo "fast-forward"). */
export async function sendNextStepNow(
  journeyId: string,
): Promise<JourneyStep | null> {
  const s = read();
  const j = journeyOf(s, journeyId);
  if (j.status !== "active")
    throw new TrackbError(
      `Journey is ${j.status}; automated steps are not sent.`,
    );
  const step = nextPendingStep(s, journeyId);
  if (!step) throw new TrackbError("No scheduled steps left on this journey.");
  deliverStep(s, step);
  finishIfDone(s, j);
  commit(s);
  return step;
}

/** Scheduler tick: send every step that is due on active journeys. */
export async function runDueSteps(): Promise<number> {
  const s = read();
  const now = nowIso();
  let sent = 0;
  for (const j of s.journeys.filter((x) => x.status === "active")) {
    for (const st of s.steps.filter(
      (x) => x.journeyId === j.id && x.status === "pending" && x.dueAt <= now,
    )) {
      deliverStep(s, st);
      if (st.status === "sent") sent += 1;
    }
    finishIfDone(s, j);
  }
  commit(s);
  return sent;
}

export async function receiveInboundReply(
  journeyId: string,
  body: string,
  channel: Channel = "sms",
): Promise<ReplyResult> {
  const text = body.trim();
  if (!text) throw new TrackbError("Reply is empty.");
  const s = read();
  const journey = journeyOf(s, journeyId);
  const patient = patientOf(s, journey.patientId);
  const c = classifyReply(text);

  const inbound = pushMessage(s, {
    patientId: patient.id,
    journeyId,
    direction: "in",
    channel,
    body: text,
    intent: c.intent,
    sentiment: c.sentiment,
    redFlag: c.redFlag,
    status: "received",
    author: "patient",
    draftReason: null,
  });
  journey.lastContactAt = inbound.createdAt;

  const attendee = attendeeForJourney(s, journeyId);
  if (attendee && attendee.outreachStatus !== "booked")
    attendee.outreachStatus = "replied";
  // A reply cancels any pending reminder whose only job was to chase a response.
  for (const st of s.steps) {
    if (
      st.journeyId === journeyId &&
      st.status === "pending" &&
      st.template === "camp_reminder"
    ) {
      st.status = "skipped";
      st.note = "Patient already replied";
    }
  }

  let autoReply: OutreachMessage | null = null;
  let draft: OutreachMessage | null = null;
  let alert: OutreachAlert | null = null;

  const raiseAlert = (severity: OutreachAlert["severity"], reason: string) => {
    const a: OutreachAlert = {
      id: newId("alt"),
      patientId: patient.id,
      journeyId,
      sourceMessageId: inbound.id,
      reason,
      severity,
      status: "open",
      assignedTo: null,
      notes: [],
      createdAt: nowIso(),
      acknowledgedAt: null,
      resolvedAt: null,
    };
    s.alerts.push(a);
    return a;
  };

  // Patient-initiated safety replies go out even if the journey is paused.
  const canAutoReply =
    patient.consent === "given" && journey.status !== "stopped";

  switch (c.intent) {
    case "emergency": {
      // Always send the fixed emergency instruction — never AI medical advice.
      autoReply = sendTemplate(
        s,
        journey,
        "emergency",
        channel === "voice" ? "sms" : channel,
      );
      alert = raiseAlert(
        "emergency",
        `Red-flag words in patient reply ("${c.matched}"). Emergency instruction (${TRACKB_CONFIG.emergencyNumber}) sent automatically.`,
      );
      if (journey.status === "active") {
        journey.status = "paused";
        journey.endedReason = "Paused automatically: emergency alert open";
      }
      break;
    }
    case "concern": {
      if (canAutoReply) autoReply = sendTemplate(s, journey, "ack_concern");
      alert = raiseAlert(
        "high",
        `Patient reported a concern ("${c.matched}") — needs nurse review`,
      );
      break;
    }
    case "nurse_call": {
      if (canAutoReply)
        autoReply = sendTemplate(s, journey, "nurse_callback", channel);
      alert = raiseAlert(
        "medium",
        "Patient asked to speak with a nurse (pressed 2)",
      );
      break;
    }
    case "book": {
      if (canAutoReply)
        autoReply = sendTemplate(s, journey, "booking_confirmed");
      alert = raiseAlert(
        "low",
        "Follow-up visit requested — call the patient to confirm a time",
      );
      if (attendee) attendee.outreachStatus = "booked";
      if (journey.type === "camp") {
        skipPendingSteps(s, journeyId, "Follow-up visit requested");
        journey.status = "completed";
        journey.endedReason = "Follow-up visit requested";
      }
      break;
    }
    case "stop": {
      if (patient.consent === "given") {
        autoReply = sendTemplate(s, journey, "stop_confirmed");
      }
      patient.consent = "withdrawn";
      patient.consentAt = nowIso();
      journey.status = "stopped";
      journey.endedReason = "Patient opted out (consent withdrawn)";
      skipPendingSteps(s, journeyId, "Consent withdrawn");
      break;
    }
    case "update": {
      if (canAutoReply) autoReply = sendTemplate(s, journey, "thanks_positive");
      break;
    }
    default: {
      // Free-form question: staff must review before anything is sent.
      draft = pushMessage(s, {
        patientId: patient.id,
        journeyId,
        direction: "out",
        channel: "sms",
        body: renderDraftHolding(patient.language, patient.displayName),
        intent: null,
        sentiment: null,
        redFlag: false,
        status: "draft",
        author: "ai_draft",
        draftReason:
          "Free-form patient question — needs staff approval before sending",
      });
    }
  }

  commit(s);
  return { inbound, autoReply, draft, alert };
}

/** Press-1 voice journey keypad: 1 book · 2 nurse · 9 stop. */
export async function pressKeypad(
  journeyId: string,
  digit: string,
): Promise<ReplyResult> {
  const mapped = digit === "9" ? "STOP" : digit;
  return receiveInboundReply(journeyId, mapped, "voice");
}

/* ------------------------------------------------------------------ */
/* Alerts                                                              */
/* ------------------------------------------------------------------ */

const SEVERITY_RANK = { emergency: 0, high: 1, medium: 2, low: 3 } as const;
const STATUS_RANK = { open: 0, acknowledged: 1, resolved: 2 } as const;

export async function listAlerts(): Promise<AlertListItem[]> {
  const s = read();
  return s.alerts
    .map((a) => ({
      ...a,
      patient: patientOf(s, a.patientId),
      sourceMessage: a.sourceMessageId
        ? (s.messages.find((m) => m.id === a.sourceMessageId) ?? null)
        : null,
      journey: a.journeyId
        ? (s.journeys.find((j) => j.id === a.journeyId) ?? null)
        : null,
    }))
    .sort(
      (a, b) =>
        STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
        b.createdAt.localeCompare(a.createdAt),
    );
}

function alertOf(s: Store, id: string) {
  return must(
    s.alerts.find((a) => a.id === id),
    "Alert",
  );
}

export async function acknowledgeAlert(
  alertId: string,
  by: string,
): Promise<void> {
  const s = read();
  const a = alertOf(s, alertId);
  if (a.status !== "open")
    throw new TrackbError("Alert is already acknowledged.");
  a.status = "acknowledged";
  a.acknowledgedAt = nowIso();
  a.assignedTo ??= by;
  commit(s);
}

export async function assignAlert(
  alertId: string,
  assignee: string,
): Promise<void> {
  const s = read();
  alertOf(s, alertId).assignedTo = assignee.trim() || null;
  commit(s);
}

export async function addAlertNote(
  alertId: string,
  body: string,
  by: string,
): Promise<void> {
  const text = body.trim();
  if (!text) throw new TrackbError("Note is empty.");
  const s = read();
  alertOf(s, alertId).notes.push({ by, at: nowIso(), body: text });
  commit(s);
}

export async function resolveAlert(alertId: string, by: string): Promise<void> {
  const s = read();
  const a = alertOf(s, alertId);
  if (a.status === "resolved")
    throw new TrackbError("Alert is already resolved.");
  a.status = "resolved";
  a.resolvedAt = nowIso();
  a.acknowledgedAt ??= a.resolvedAt;
  a.assignedTo ??= by;
  commit(s);
}

/* ------------------------------------------------------------------ */
/* Camps                                                               */
/* ------------------------------------------------------------------ */

export async function listCamps(): Promise<CampListItem[]> {
  const s = read();
  return s.camps
    .map((c) => {
      const att = s.attendees.filter((a) => a.campId === c.id);
      return {
        ...c,
        attendeeCount: att.length,
        flaggedCount: att.filter((a) => a.riskFlags.length > 0).length,
        bookedCount: att.filter((a) => a.outreachStatus === "booked").length,
      };
    })
    .sort((a, b) => b.heldOn.localeCompare(a.heldOn));
}

export async function getCamp(campId: string): Promise<CampDetail | null> {
  const s = read();
  const camp = s.camps.find((c) => c.id === campId);
  if (!camp) return null;
  return {
    camp,
    attendees: s.attendees
      .filter((a) => a.campId === campId)
      .map((a) => ({ ...a, patient: patientOf(s, a.patientId) }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

export async function createCamp(data: CreateCampInput): Promise<HealthCamp> {
  const s = read();
  const code = data.code.trim().toUpperCase();
  if (s.camps.some((c) => c.code === code))
    throw new TrackbError(`Camp code ${code} is already in use.`);
  const camp: HealthCamp = {
    id: newId("camp"),
    code,
    name: data.name.trim(),
    location: data.location.trim(),
    heldOn: new Date(`${data.heldOn}T09:00:00`).toISOString(),
    createdAt: nowIso(),
  };
  s.camps.push(camp);
  commit(s);
  return camp;
}

export async function checkInAttendee(
  campId: string,
  data: CheckInAttendeeInput,
): Promise<CampAttendee> {
  const s = read();
  must(
    s.camps.find((c) => c.id === campId),
    "Camp",
  );
  const now = nowIso();
  const seq = String(3100 + s.patients.length + 1);
  const patient: TrackbPatient = {
    id: newId("pat"),
    ref: `GH-${seq}`,
    displayName: data.displayName.trim(),
    phone: data.phone.trim(),
    language: data.language,
    consent: data.consent ? "given" : "missing",
    consentAt: data.consent ? now : null,
  };
  s.patients.push(patient);
  const attendee: CampAttendee = {
    id: newId("att"),
    campId,
    patientId: patient.id,
    systolic: data.systolic,
    diastolic: data.diastolic,
    glucose: data.glucose,
    riskFlags: evaluateRiskFlags(data),
    outreachStatus: data.consent ? "not_started" : "no_consent",
    journeyId: null,
    attempts: 0,
    createdAt: now,
  };
  s.attendees.push(attendee);
  commit(s);
  return attendee;
}

/** Start follow-up for every consented attendee who has not been contacted yet. */
export async function startCampOutreach(
  campId: string,
): Promise<{ started: number; skippedNoConsent: number }> {
  const s = read();
  must(
    s.camps.find((c) => c.id === campId),
    "Camp",
  );
  let started = 0;
  for (const a of s.attendees.filter(
    (x) => x.campId === campId && x.outreachStatus === "not_started",
  )) {
    if (patientOf(s, a.patientId).consent !== "given") {
      a.outreachStatus = "no_consent";
      continue;
    }
    createJourneyWithSteps(
      s,
      { patientId: a.patientId, type: "camp", appointmentId: null, campId },
      (j) => {
        a.journeyId = j.id;
      },
    );
    started += 1;
  }
  const skippedNoConsent = s.attendees.filter(
    (x) => x.campId === campId && x.outreachStatus === "no_consent",
  ).length;
  commit(s);
  return { started, skippedNoConsent };
}

export async function getCampFunnel(campId: string): Promise<CampFunnel> {
  const s = read();
  const att = s.attendees.filter((a) => a.campId === campId);
  const st = (...xs: CampAttendee["outreachStatus"][]) =>
    att.filter((a) => xs.includes(a.outreachStatus)).length;
  return {
    attended: att.length,
    consented: att.filter((a) => a.outreachStatus !== "no_consent").length,
    reached: st("reached", "replied", "booked", "lost"),
    replied: st("replied", "booked"),
    booked: st("booked"),
    lost: st("lost", "declined"),
  };
}

export async function getCampCallList(
  campId: string,
): Promise<CallListEntry[]> {
  const s = read();
  return s.attendees
    .filter(
      (a) =>
        a.campId === campId &&
        (a.outreachStatus === "reached" || a.outreachStatus === "lost"),
    )
    .map((a) => {
      const lastOut = s.messages
        .filter(
          (m) =>
            m.journeyId === a.journeyId &&
            m.direction === "out" &&
            m.status === "sent",
        )
        .sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0];
      return {
        attendeeId: a.id,
        patient: patientOf(s, a.patientId),
        riskFlags: a.riskFlags,
        attempts: a.attempts,
        lastContactAt: lastOut?.createdAt ?? null,
        journeyId: a.journeyId,
        outreachStatus: a.outreachStatus,
      };
    })
    .sort(
      (x, y) =>
        y.riskFlags.length - x.riskFlags.length || y.attempts - x.attempts,
    );
}

export async function recordCallOutcome(
  attendeeId: string,
  outcome: "no_answer" | "booked" | "declined",
  by: string,
): Promise<void> {
  const s = read();
  const a = must(
    s.attendees.find((x) => x.id === attendeeId),
    "Attendee",
  );
  a.attempts += 1;
  if (outcome === "booked") a.outreachStatus = "booked";
  if (outcome === "declined") a.outreachStatus = "declined";
  if (a.journeyId) {
    const j = journeyOf(s, a.journeyId);
    const label =
      outcome === "booked"
        ? "booked a visit"
        : outcome === "declined"
          ? "declined"
          : "no answer";
    j.lastContactAt = nowIso();
    pushMessage(s, {
      patientId: a.patientId,
      journeyId: j.id,
      direction: "out",
      channel: "voice",
      body: `Staff phone call by ${by}: ${label}.`,
      intent: null,
      sentiment: null,
      redFlag: false,
      status: "sent",
      author: "staff",
      draftReason: null,
    });
    if (outcome !== "no_answer" && j.status === "active") {
      skipPendingSteps(s, j.id, `Call outcome: ${label}`);
      j.status = "completed";
      j.endedReason = `Staff call: ${label}`;
    }
  }
  commit(s);
}
