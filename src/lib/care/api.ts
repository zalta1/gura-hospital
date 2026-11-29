/**
 * Typed client for the Gura Care Connect API (`/care/*`, see docs/hackathon/care-contract.md).
 *
 * Patient and doctor tokens live under separate sessionStorage keys and are passed explicitly as
 * `Authorization` so a doctor tab and a patient tab can coexist without clobbering the main
 * portal token (`gura_access_token`, managed by storeAuth in src/lib/api.ts).
 */
import { apiFetch } from "@/lib/api";
import type {
  CareAlert,
  ClinicianBrief,
  CareMe,
  CareMessage,
  DemoDoctor,
  DemoPatient,
  DoctorPatientDetail,
  DoctorPatientRow,
  DoctorSession,
  PatientSession,
  WellnessAnswer,
  WellnessQuestion,
  WellnessSubmitResult,
} from "./types";

export * from "./types";

export const PATIENT_KEY = "gura_care_patient";
export const DOCTOR_KEY = "gura_care_doctor";

function readJson<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  const raw = sessionStorage.getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function getPatientSession(): PatientSession | null {
  return readJson<PatientSession>(PATIENT_KEY);
}
export function getDoctorSession(): DoctorSession | null {
  return readJson<DoctorSession>(DOCTOR_KEY);
}
export function clearCareSessions() {
  sessionStorage.removeItem(PATIENT_KEY);
  sessionStorage.removeItem(DOCTOR_KEY);
}

function withToken(token: string | undefined, init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return { ...init, headers };
}

function patientFetch<T>(path: string, init: RequestInit = {}) {
  const s = getPatientSession();
  if (!s) return Promise.reject(new Error("No Care Connect patient session"));
  return apiFetch<T>(path, withToken(s.access_token, init));
}

function doctorFetch<T>(path: string, init: RequestInit = {}) {
  const s = getDoctorSession();
  if (!s) return Promise.reject(new Error("No Care Connect doctor session"));
  return apiFetch<T>(path, withToken(s.access_token, init));
}

const post = (body?: unknown): RequestInit => ({
  method: "POST",
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

// --- Public demo -----------------------------------------------------------
export const listDemoPatients = () => apiFetch<DemoPatient[]>("/care/demo-patients");
export const listDemoDoctors = () => apiFetch<DemoDoctor[]>("/care/demo-doctors");

export type CareProviderLookup = { provider_id: string; name: string; slug: string };

export function lookupCareProvider(q: {
  slug?: string | null | undefined;
  email?: string | null | undefined;
  name?: string | null | undefined;
}): Promise<CareProviderLookup> {
  const p = new URLSearchParams();
  if (q.slug) p.set("slug", q.slug);
  if (q.email) p.set("email", q.email);
  if (q.name) p.set("name", q.name);
  return apiFetch<CareProviderLookup>(`/care/providers/lookup?${p.toString()}`);
}

export async function startPatientSession(patientId: string): Promise<PatientSession> {
  const s = await apiFetch<PatientSession>("/care/patient-session", post({ patient_id: patientId }));
  sessionStorage.setItem(PATIENT_KEY, JSON.stringify(s));
  return s;
}

export async function startDoctorSession(providerId: string): Promise<DoctorSession> {
  const s = await apiFetch<DoctorSession>("/care/doctor-session", post({ provider_id: providerId }));
  sessionStorage.setItem(DOCTOR_KEY, JSON.stringify(s));
  return s;
}

/** Reuse the stored session if it matches, otherwise mint a new demo session. */
export async function ensurePatientSession(patientId: string) {
  const s = getPatientSession();
  if (s && String(s.patient_id) === String(patientId)) return s;
  return startPatientSession(patientId);
}
export async function ensureDoctorSession(providerId: string) {
  const s = getDoctorSession();
  if (s && String(s.provider_id) === String(providerId)) return s;
  return startDoctorSession(providerId);
}

// --- Patient ---------------------------------------------------------------
export const getMe = () => patientFetch<CareMe>("/care/me");
export const getMyMessages = () => patientFetch<CareMessage[]>("/care/me/messages");
export const sendMyMessage = (body: string) => patientFetch<CareMessage>("/care/me/messages", post({ body }));
export const getWellnessQuestions = () => patientFetch<WellnessQuestion[]>("/care/wellness/questions");
export const submitWellness = (answers: Record<string, WellnessAnswer>) =>
  patientFetch<WellnessSubmitResult>("/care/me/wellness", post({ answers }));

// --- Doctor ----------------------------------------------------------------
export const getDoctorPatients = () => doctorFetch<DoctorPatientRow[]>("/care/doctor/patients");
export const getDoctorPatient = (patientId: string) =>
  doctorFetch<DoctorPatientDetail>(`/care/doctor/patients/${encodeURIComponent(patientId)}`);
export const getClinicianBrief = (patientId: string) =>
  doctorFetch<ClinicianBrief>(`/care/doctor/patients/${encodeURIComponent(patientId)}/brief`);
export const sendDoctorMessage = (patientId: string, body: string) =>
  doctorFetch<CareMessage>(`/care/doctor/patients/${encodeURIComponent(patientId)}/messages`, post({ body }));
export const requestAiDraft = (patientId: string) =>
  doctorFetch<CareMessage>(`/care/doctor/patients/${encodeURIComponent(patientId)}/ai-draft`, post());
export const approveDraft = (messageId: string, body?: string) =>
  doctorFetch<CareMessage>(
    `/care/doctor/messages/${encodeURIComponent(messageId)}/approve`,
    post(body === undefined ? {} : { body }),
  );
export const rejectDraft = (messageId: string) =>
  doctorFetch<CareMessage>(`/care/doctor/messages/${encodeURIComponent(messageId)}/reject`, post());
export const getDoctorAlerts = (status: "open" | "acknowledged" | "resolved" = "open") =>
  doctorFetch<CareAlert[]>(`/care/doctor/alerts?status=${status}`);
export const acknowledgeAlert = (alertId: string) =>
  doctorFetch<CareAlert>(`/care/doctor/alerts/${encodeURIComponent(alertId)}/acknowledge`, post());
export const resolveAlert = (alertId: string) =>
  doctorFetch<CareAlert>(`/care/doctor/alerts/${encodeURIComponent(alertId)}/resolve`, post());
