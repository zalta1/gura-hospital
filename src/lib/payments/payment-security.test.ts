import assert from "node:assert/strict";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import test from "node:test";
import { authorizeHospitalMessagingAuthorization } from "../api-auth.ts";
import { creditsForShillings, formatKenyanPrice } from "./money.ts";
import { MpesaPaymentProvider, TestPaymentProvider, testPaymentsEnabled } from "./provider.ts";
import { confirmTestVisitPayment } from "./settle.server.ts";

const AMINA = "20000000-0000-0000-0000-000000000001";
const OTHER = "20000000-0000-0000-0000-000000000002";
const AMARA = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const TARIFF = "71000000-0000-0000-0000-000000000001";
const PHONE = "+254701007919";
const NATIONAL_ID = "30000001";

test("prices are shown in shillings and whole credits", () => {
  assert.equal(creditsForShillings(1500), 30);
  assert.equal(formatKenyanPrice(1500), "KSh 1,500 · 30 GR");
  assert.equal(formatKenyanPrice(3000), "KSh 3,000 · 60 GR");
});

test("a long bearer token is not treated as hospital authorization", async () => {
  const previous = process.env["INTERNAL_API_SECRET"];
  delete process.env["INTERNAL_API_SECRET"];
  delete process.env["LOVABLE_CRON_SECRET"];
  const result = await authorizeHospitalMessagingAuthorization("Bearer this-is-a-long-token-but-not-a-session");
  assert.equal(result.authorized, false);
  if (previous) process.env["INTERNAL_API_SECRET"] = previous;
});

test("M-Pesa cannot confirm a payment", async () => {
  await assert.rejects(() => new MpesaPaymentProvider().confirm(), /not configured/);
  await assert.rejects(
    () =>
      new MpesaPaymentProvider().initiateStkPush({
        phone: "+254712345678",
        amountKsh: 1500,
        accountReference: "RA-001",
      }),
    /not configured/,
  );
});

test("simulated payment is refused unless test mode is explicit and this is not production", async () => {
  const mode = process.env["GURA_PAYMENT_MODE"];
  const nodeEnv = process.env["NODE_ENV"];
  delete process.env["GURA_PAYMENT_MODE"];
  process.env["NODE_ENV"] = "development";
  assert.equal(testPaymentsEnabled(), false);
  await assert.rejects(() => new TestPaymentProvider().confirm(), /turned off/);

  process.env["GURA_PAYMENT_MODE"] = "test";
  process.env["NODE_ENV"] = "production";
  assert.equal(testPaymentsEnabled(), false);
  await assert.rejects(() => new TestPaymentProvider().confirm(), /turned off/);

  process.env["GURA_PAYMENT_MODE"] = "test";
  process.env["NODE_ENV"] = "test";
  const confirmed = await new TestPaymentProvider().confirm();
  assert.match(confirmed.providerReference, /^TEST-/);

  if (mode === undefined) delete process.env["GURA_PAYMENT_MODE"];
  else process.env["GURA_PAYMENT_MODE"] = mode;
  if (nodeEnv === undefined) delete process.env["NODE_ENV"];
  else process.env["NODE_ENV"] = nodeEnv;
});

function requiredEnv(): { url: string; anon: string; service: string } | null {
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const anon =
    process.env["SUPABASE_ANON_KEY"] ||
    process.env["VITE_SUPABASE_ANON_KEY"] ||
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    "";
  const service = process.env["SUPABASE_SERVICE_ROLE_KEY"] || "";
  if (!url || !anon || !service) return null;
  return { url, anon, service };
}

function client(url: string, key: string): SupabaseClient {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signIn(url: string, anon: string, email: string, password: string): Promise<SupabaseClient> {
  const db = client(url, anon);
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`${email}: ${error.message}`);
  return db;
}

test("cross-patient access, audit forgery, unapproved reports, and payment tickets", async (t) => {
  const env = requiredEnv();
  if (!env) {
    t.skip("SUPABASE_URL, anon key, and service role key are required");
    return;
  }
  const service = client(env.url, env.service);
  const anon = client(env.url, env.anon);
  const amina = await signIn(env.url, env.anon, "amina.wanjiru@patient.example", "GuraPatient2026!");
  const staff = await signIn(env.url, env.anon, "priya.nair@gura.example", "gura-staff-demo");
  const doctor = await signIn(env.url, env.anon, "doctor@gura.example", "gura-demo-2026");
  const otherDoctor = await signIn(env.url, env.anon, "doctor2@gura.example", "gura-demo-2026");

  const { data: before } = await service.from("patients").select("phone").eq("id", AMINA).single();
  assert.equal(before?.phone, PHONE);

  const { data: otherRows } = await amina.from("patients").select("id, phone").eq("id", OTHER);
  assert.equal(otherRows?.length ?? 0, 0);

  await amina.from("patients").update({ phone: "+254700000000" }).eq("id", OTHER);
  await staff.from("patients").update({ phone: "+254700000001", dob: "1900-01-01" }).eq("id", AMINA);
  const booking = await anon.rpc("submit_booking", {
    p_full_name: "Someone Else",
    p_email: "amina.wanjiru@patient.example",
    p_phone: "+254700000002",
    p_reason: "overwrite",
    p_dob: "1900-01-01",
  });
  assert.ok(booking.error, "anonymous booking must be rejected");
  const { data: after } = await service.from("patients").select("phone, dob, full_name").eq("id", AMINA).single();
  assert.equal(after?.phone, PHONE);
  assert.equal(after?.full_name, "Amina Wanjiru");
  assert.notEqual(after?.dob, "1900-01-01");

  const forged = await amina.from("audit_log").insert({
    actor_id: "11111111-1111-1111-1111-111111111111",
    action: "forged.by.patient",
    detail: "should not exist",
  });
  assert.ok(forged.error, "a patient must not insert an audit row");
  const staffForged = await staff.from("audit_log").insert({ action: "forged.by.staff" });
  assert.ok(staffForged.error, "staff must not insert an audit row");
  const { data: realAudit } = await service.from("audit_log").select("id").limit(1);
  const auditId = realAudit?.[0]?.id as string | undefined;
  if (auditId) {
    const edited = await service.from("audit_log").update({ detail: "rewritten" }).eq("id", auditId);
    assert.ok(edited.error, "audit rows cannot be edited, including with the service role");
    const removed = await service.from("audit_log").delete().eq("id", auditId);
    assert.ok(removed.error, "audit rows cannot be deleted");
  }

  const draft = await service
    .from("patient_reports")
    .insert({
      patient_id: AMINA,
      doctor_id: AMARA,
      diagnosis: "AI draft: private diagnosis",
      notes: "AI draft notes",
      vitals: { bp: "120/80", source: "ai_draft" },
      ai_drafted: true,
      approved_by_doctor: true,
    })
    .select("id, approved_by_doctor")
    .single();
  assert.equal(draft.error, null);
  assert.equal(draft.data?.approved_by_doctor, false);
  const reportId = draft.data?.id as string;

  const patientDraft = await amina.from("patient_reports").select("diagnosis, notes, vitals").eq("id", reportId);
  assert.equal(patientDraft.data?.length ?? 0, 0);
  const staffDraft = await staff.from("patient_reports").select("id").eq("id", reportId);
  assert.equal(staffDraft.data?.length ?? 0, 0);
  const otherDraft = await otherDoctor.from("patient_reports").select("id").eq("id", reportId);
  assert.equal(otherDraft.data?.length ?? 0, 0);
  const owningDraft = await doctor.from("patient_reports").select("diagnosis").eq("id", reportId);
  assert.equal(owningDraft.data?.[0]?.diagnosis, "AI draft: private diagnosis");

  const patientApproval = await amina.from("patient_reports").update({ approved_by_doctor: true }).eq("id", reportId).select("id");
  assert.equal(patientApproval.data?.length ?? 0, 0);
  const { data: stillDraft } = await service.from("patient_reports").select("approved_by_doctor").eq("id", reportId).single();
  assert.equal(stillDraft?.approved_by_doctor, false);

  const approval = await doctor.from("patient_reports").update({ approved_by_doctor: true }).eq("id", reportId).select("approved_by_doctor");
  assert.equal(approval.error, null);
  assert.equal(approval.data?.[0]?.approved_by_doctor, true);
  const visible = await amina.from("patient_reports").select("diagnosis").eq("id", reportId);
  assert.equal(visible.data?.[0]?.diagnosis, "AI draft: private diagnosis");

  const wrongId = await amina.rpc("begin_visit_checkout", {
    p_tariff_id: TARIFF,
    p_phone: PHONE,
    p_national_id: "99999999",
  });
  assert.ok(wrongId.error, "a wrong national ID must not start checkout");

  const started = await amina.rpc("begin_visit_checkout", {
    p_tariff_id: TARIFF,
    p_phone: "0701007919",
    p_national_id: NATIONAL_ID,
  });
  assert.equal(started.error, null);
  const paymentId = started.data?.[0]?.payment_id as string;
  const secret = started.data?.[0]?.client_secret as string;
  assert.ok(paymentId && secret);
  assert.equal(started.data?.[0]?.amount_ksh, 1500);

  await amina.from("visit_payments").update({ status: "succeeded" }).eq("id", paymentId);
  const { data: pending } = await service.from("visit_payments").select("status").eq("id", paymentId).single();
  assert.equal(pending?.status, "pending");
  const directTicket = await amina.from("visit_tickets").insert({
    public_code: "GH-FORGED1",
    patient_id: AMINA,
    payment_id: paymentId,
    tariff_id: TARIFF,
  });
  assert.ok(directTicket.error, "a patient cannot insert a ticket");

  const settleAsPatient = await amina.rpc("settle_visit_payment", {
    p_payment_id: paymentId,
    p_client_secret: secret,
    p_provider_reference: "TEST-from-patient",
  });
  assert.ok(settleAsPatient.error, "the patient cannot settle a payment directly");

  const mode = process.env["GURA_PAYMENT_MODE"];
  const nodeEnv = process.env["NODE_ENV"];
  process.env["GURA_PAYMENT_MODE"] = "test";
  process.env["NODE_ENV"] = "production";
  await assert.rejects(() => confirmTestVisitPayment({ paymentId, clientSecret: secret }), /turned off|production|Simulated/);
  const { data: stillPending } = await service.from("visit_payments").select("status").eq("id", paymentId).single();
  assert.equal(stillPending?.status, "pending");

  process.env["NODE_ENV"] = "test";
  const ticket = await confirmTestVisitPayment({ paymentId, clientSecret: secret });
  assert.match(ticket.publicCode, /^RA-\d{3,}$/);
  assert.equal(ticket.channel, "online");
  assert.equal(ticket.amountKsh, 1500);
  const { data: queuedOnline } = await service
    .from("queue_entries")
    .select("channel, status")
    .eq("ticket_id", ticket.ticketId)
    .single();
  assert.equal(queuedOnline?.channel, "online");
  assert.equal(queuedOnline?.status, "waiting");
  const { data: ticketStatus } = await service.from("visit_tickets").select("status").eq("id", ticket.ticketId).single();
  assert.equal(ticketStatus?.status, "waiting");
  const { data: ownTicket } = await amina.from("visit_tickets").select("public_code").eq("public_code", ticket.publicCode);
  assert.equal(ownTicket?.[0]?.public_code, ticket.publicCode);
  const { data: staffSees } = await staff.from("visit_tickets").select("public_code").eq("public_code", ticket.publicCode);
  assert.equal(staffSees?.[0]?.public_code, ticket.publicCode);

  const unregistered = await staff.rpc("issue_visit_checkout_code", { p_patient_id: OTHER });
  assert.ok(unregistered.error, "a patient who has not signed up cannot be given a visit code");
  const issued = await staff.rpc("issue_visit_checkout_code", { p_patient_id: AMINA });
  assert.equal(issued.error, null);
  const code = issued.data?.[0]?.checkout_code as string;
  assert.ok(code);

  const coded = await anon.rpc("begin_visit_checkout", {
    p_tariff_id: TARIFF,
    p_phone: PHONE,
    p_national_id: NATIONAL_ID,
    p_checkout_code: code,
  });
  assert.equal(coded.error, null);
  const second = await confirmTestVisitPayment({
    paymentId: coded.data?.[0]?.payment_id as string,
    clientSecret: coded.data?.[0]?.client_secret as string,
  });
  assert.match(second.publicCode, /^RA-\d{3,}$/);
  assert.notEqual(second.publicCode, ticket.publicCode);
  const reused = await anon.rpc("begin_visit_checkout", {
    p_tariff_id: TARIFF,
    p_phone: PHONE,
    p_national_id: NATIONAL_ID,
    p_checkout_code: code,
  });
  assert.ok(reused.error, "a one-time code cannot be reused");

  if (mode === undefined) delete process.env["GURA_PAYMENT_MODE"];
  else process.env["GURA_PAYMENT_MODE"] = mode;
  if (nodeEnv === undefined) delete process.env["NODE_ENV"];
  else process.env["NODE_ENV"] = nodeEnv;
});
