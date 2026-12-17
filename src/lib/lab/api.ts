import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

export type LabCatalogTest = {
  id: string;
  code: string;
  name: string;
  caution: string | null;
  unit: string | null;
  referenceRange: string | null;
  priceKsh: number;
};

export type LabCheckout = {
  orderId: string;
  paymentId: string | null;
  clientSecret: string | null;
  amountKsh: number;
  channel: string | null;
  phone: string | null;
  paybill: string;
  accountReference: string;
  ticketCode: string;
};

export type LabQueueItem = {
  id: string;
  testId: string;
  name: string;
  unit: string | null;
  referenceRange: string | null;
  caution: string | null;
  result: { value: string; unit: string | null; referenceRange: string | null; flag: string; version: number } | null;
};

export type LabQueueOrder = {
  id: string;
  ticketCode: string;
  patientName: string;
  dob: string | null;
  priority: string;
  status: string;
  orderingDoctor: string;
  sampleAccession: string | null;
  identityConfirmed: boolean;
  rejectionReason: string | null;
  seniorNote: string | null;
  amountKsh: number;
  items: LabQueueItem[];
};

export type DoctorLabOrder = {
  id: string;
  ticketId: string;
  ticketCode: string;
  patientId: string;
  patientName: string;
  dob: string | null;
  priority: string;
  status: string;
  clinicalNote: string | null;
  orderingDoctorId: string;
  orderingDoctorName: string;
  mine: boolean;
  critical: boolean;
  items: Array<{ name: string; value: string | null; unit: string | null; referenceRange: string | null; flag: string | null; version: number | null }>;
};

export type CriticalAlert = {
  id: string;
  orderId: string;
  ticketCode: string;
  patientName: string;
  createdAt: string;
  acknowledgedAt: string | null;
};

export type PatientLabOrder = {
  id: string;
  ticketCode: string;
  status: string;
  statusLabel: string;
  priority: string;
  amountKsh: number;
  orderedAt: string;
  doctorName: string;
  canPay: boolean;
  accountReference: string;
  released: boolean;
  conclusion: string | null;
  tests: string[];
  results: Array<{ name: string; value: string; unit: string | null; referenceRange: string | null; flag: string }> | null;
};

export type PatientLabPortal = {
  paybill: string;
  outstandingKsh: number;
  orders: PatientLabOrder[];
};

function asRecord(value: Json): Record<string, Json | undefined> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  return {};
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

export function listLabCatalog() {
  return rpc<LabCatalogTest[]>("list_lab_catalog");
}

export function createLabOrder(input: { ticketId: string; testIds: string[]; priority: "routine" | "urgent"; clinicalNote: string }) {
  return rpc<LabCheckout>("create_lab_order", {
    p_ticket_id: input.ticketId,
    p_test_ids: input.testIds,
    p_priority: input.priority,
    p_clinical_note: input.clinicalNote || null,
  });
}

export function beginLabPayment(orderId: string, channel: "doctor_prompt" | "patient_portal" | "reception" | "paybill") {
  return rpc<LabCheckout>("begin_lab_payment", { p_order_id: orderId, p_channel: channel });
}

export async function confirmLabCheckout(checkout: LabCheckout) {
  const response = await fetch("/api/payments/lab-confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paymentId: checkout.paymentId, clientSecret: checkout.clientSecret }),
  });
  const body = (await response.json()) as { ok?: boolean; error?: string };
  if (!response.ok || !body.ok) throw new Error(body.error || "Payment could not be confirmed.");
}

export async function confirmPaybill(orderId: string) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sign in again to pay.");
  const response = await fetch("/api/payments/lab-paybill", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ orderId }),
  });
  const body = (await response.json()) as { ok?: boolean; error?: string };
  if (!response.ok || !body.ok) throw new Error(body.error || "Paybill payment could not be confirmed.");
}

export async function dispatchResultSms() {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return;
  await fetch("/api/lab/notify", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function doctorTicketsForPatient(patientId: string) {
  return rpc<Array<{ ticketId: string; publicCode: string; status: string; departmentName: string }>>("doctor_tickets_for_patient", {
    p_patient_id: patientId,
  });
}

export async function labIncomingQueue(): Promise<{ level: string; orders: LabQueueOrder[] }> {
  const data = await rpc<Json>("lab_incoming_queue");
  const row = asRecord(data);
  const orders = row["orders"];
  return {
    level: String(row["level"] ?? "technician"),
    orders: (Array.isArray(orders) ? orders : []) as LabQueueOrder[],
  };
}

export function labCallPatient(orderId: string) {
  return rpc<{ announcement: string }>("lab_call_patient", { p_order_id: orderId });
}

export function labConfirmIdentity(orderId: string, match: string) {
  return rpc("lab_confirm_identity", { p_order_id: orderId, p_match: match });
}

export function labCollectSample(orderId: string) {
  return rpc<{ accession: string }>("lab_collect_sample", { p_order_id: orderId });
}

export function labRejectSample(orderId: string, reason: string) {
  return rpc("lab_reject_sample", { p_order_id: orderId, p_reason: reason });
}

export function labEnterResult(input: { itemId: string; value: string; unit: string; referenceRange: string; flag: string }) {
  return rpc("lab_enter_result", {
    p_order_item_id: input.itemId,
    p_value: input.value,
    p_unit: input.unit,
    p_reference_range: input.referenceRange,
    p_flag: input.flag,
  });
}

export function labSubmitResults(orderId: string) {
  return rpc<{ status: string }>("lab_submit_results", { p_order_id: orderId });
}

export function labSeniorReview(orderId: string, decision: "approve" | "return", note: string) {
  return rpc("lab_senior_review", { p_order_id: orderId, p_decision: decision, p_note: note });
}

export function doctorLabInbox() {
  return rpc<DoctorLabOrder[]>("doctor_lab_inbox");
}

export function doctorCriticalAlerts() {
  return rpc<CriticalAlert[]>("doctor_critical_alerts");
}

export function acknowledgeCritical(alertId: string) {
  return rpc("doctor_acknowledge_critical", { p_alert_id: alertId });
}

export function releaseLabResults(orderId: string, conclusion: string) {
  return rpc("doctor_release_lab_results", { p_order_id: orderId, p_conclusion: conclusion });
}

export function approveLabCall(orderId: string) {
  return rpc<{ ticketCode: string; waitingAhead: number; position: number }>("doctor_approve_lab_call", { p_order_id: orderId });
}

export function claimLabReview(orderId: string) {
  return rpc("doctor_claim_lab_review", { p_order_id: orderId });
}

export async function patientLabPortal(): Promise<PatientLabPortal> {
  const data = await rpc<Json>("patient_lab_portal");
  const row = asRecord(data);
  const orders = row["orders"];
  return {
    paybill: String(row["paybill"] ?? "247247"),
    outstandingKsh: Number(row["outstandingKsh"] ?? 0),
    orders: (Array.isArray(orders) ? orders : []) as PatientLabOrder[],
  };
}

export type StaffLabOrder = {
  id: string;
  ticketCode: string;
  patientName: string;
  status: string;
  amountKsh: number;
  priority: string;
  tests: string[];
  paybill: string;
  accountReference: string;
  canPay: boolean;
};

export function staffLabOrders(ticketCode: string) {
  return rpc<StaffLabOrder[]>("staff_lab_orders", { p_ticket_code: ticketCode });
}

export type AdminLabTest = LabCatalogTest & { active: boolean };

export async function adminLabPriceList(): Promise<{
  paybill: string;
  counts: Record<string, number>;
  tests: AdminLabTest[];
}> {
  const data = await rpc<Json>("admin_list_lab_tests");
  const row = asRecord(data);
  const tests = row["tests"];
  return {
    paybill: String(row["paybill"] ?? ""),
    counts: (row["counts"] ?? {}) as Record<string, number>,
    tests: (Array.isArray(tests) ? tests : []) as AdminLabTest[],
  };
}

export function adminSaveLabTest(input: {
  id: string | null;
  code: string;
  name: string;
  priceKsh: number;
  active: boolean;
  caution: string;
  unit: string;
  referenceRange: string;
  password: string;
}) {
  return rpc("admin_save_lab_test", {
    p_id: input.id,
    p_code: input.code,
    p_name: input.name,
    p_price_ksh: input.priceKsh,
    p_active: input.active,
    p_caution: input.caution,
    p_unit: input.unit,
    p_reference_range: input.referenceRange,
    p_password: input.password,
  });
}
