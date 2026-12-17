import assert from "node:assert/strict";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import test from "node:test";
import { confirmLabPaybill, confirmTestLabPayment } from "./payments.server.ts";
import { confirmTestVisitPayment } from "../payments/settle.server.ts";

const AMINA = "20000000-0000-0000-0000-000000000001";
const AMARA = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const AMARA_PROFILE = "33333333-3333-3333-3333-333333333333";
const CALLUM = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const TARIFF = "71000000-0000-0000-0000-000000000001";
const FBC = "c1000000-0000-0000-0000-000000000001";
const RBS = "c1000000-0000-0000-0000-000000000006";
const PHONE = "+254701007919";
const NATIONAL_ID = "30000001";
const SENTINEL = "CRIT-17.2";
const CORRECTED = "CRIT-18.0";

const EXPECTED = [
  ["fbc", "Full Blood Count (FBC / CBC)", 1000],
  ["malaria-bs", "Malaria Blood Slide (Microscopy)", 600],
  ["malaria-rdt", "Malaria Rapid Diagnostic Test (RDT)", 900],
  ["urinalysis", "Urinalysis", 500],
  ["stool", "Stool Microscopy & Analysis", 1650],
  ["rbs-fbs", "Random / Fasting Blood Sugar (RBS / FBS)", 400],
  ["hba1c", "HbA1c (3-Month Blood Sugar)", 2000],
  ["lipid", "Lipid Profile", 3500],
  ["lft", "Liver Function Test (LFT)", 3000],
  ["uec", "Kidney / Renal Function Test (UECs)", 1400],
  ["pregnancy", "Pregnancy Test (Urine hCG)", 500],
  ["hiv-rapid", "HIV Rapid Screening Test", 650],
  ["blood-group", "Blood Group & Rhesus Factor", 500],
  ["typhoid", "Typhoid Antigen / Culture Screen", 1200],
  ["h-pylori", "H. pylori Stool Antigen", 2400],
] as const;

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

async function ticketCount(service: SupabaseClient): Promise<number> {
  const { count, error } = await service.from("visit_tickets").select("id", { count: "exact", head: true });
  if (error) throw new Error(error.message);
  return count ?? 0;
}

async function payVisit(amina: SupabaseClient): Promise<{ ticketId: string; publicCode: string }> {
  const started = await amina.rpc("begin_visit_checkout", {
    p_tariff_id: TARIFF,
    p_phone: PHONE,
    p_national_id: NATIONAL_ID,
  });
  if (started.error) throw new Error(started.error.message);
  const row = (Array.isArray(started.data) ? started.data[0] : started.data) as {
    payment_id: string;
    client_secret: string;
  };
  const ticket = await confirmTestVisitPayment({ paymentId: row.payment_id, clientSecret: row.client_secret });
  return { ticketId: ticket.ticketId, publicCode: ticket.publicCode };
}

type Checkout = {
  orderId: string;
  paymentId: string;
  clientSecret: string;
  ticketCode: string;
  amountKsh: number;
};

async function orderTests(doctor: SupabaseClient, ticketId: string, testIds: string[], note = ""): Promise<Checkout> {
  const created = await doctor.rpc("create_lab_order", {
    p_ticket_id: ticketId,
    p_test_ids: testIds,
    p_priority: "urgent",
    p_clinical_note: note,
  });
  if (created.error) throw new Error(created.error.message);
  return created.data as Checkout;
}

test("laboratory catalog prices are exact GR multiples", () => {
  for (const [, , price] of EXPECTED) {
    assert.equal(price % 50, 0);
  }
  assert.equal(EXPECTED.length, 15);
});

test("doctor orders, four payment channels, senior verification, release, queue, and access checks", async (t) => {
  const env = requiredEnv();
  if (!env) {
    t.skip("SUPABASE_URL, anon key, and service role key are required");
    return;
  }
  const mode = process.env["GURA_PAYMENT_MODE"];
  const nodeEnv = process.env["NODE_ENV"];
  process.env["GURA_PAYMENT_MODE"] = "test";
  process.env["NODE_ENV"] = "test";

  const service = client(env.url, env.service);
  const doctor = await signIn(env.url, env.anon, "doctor@gura.example", "gura-demo-2026");
  const callum = await signIn(env.url, env.anon, "doctor2@gura.example", "gura-demo-2026");
  const amina = await signIn(env.url, env.anon, "amina.wanjiru@patient.example", "GuraPatient2026!");
  const staff = await signIn(env.url, env.anon, "priya.nair@gura.example", "gura-staff-demo");
  const admin = await signIn(env.url, env.anon, "admin@gurahospital.demo", "DemoGura2026!");
  const tech = await signIn(env.url, env.anon, "labtech@gura.example", "gura-lab-demo");
  const senior = await signIn(env.url, env.anon, "senior.lab@gura.example", "gura-lab-senior");

  try {
    const catalog = await doctor.rpc("list_lab_catalog");
    assert.equal(catalog.error, null);
    const tests = catalog.data as Array<{ code: string; name: string; priceKsh: number }>;
    assert.equal(tests.length, 15);
    for (const [code, name, price] of EXPECTED) {
      const row = tests.find((item) => item.code === code);
      assert.ok(row, code);
      assert.equal(row?.name, name);
      assert.equal(row?.priceKsh, price);
    }
    const typhoid = tests.find((item) => item.code === "typhoid");
    assert.match(JSON.stringify(typhoid), /Widal/i);

    const before = await ticketCount(service);
    const visit = await payVisit(amina);
    assert.equal(await ticketCount(service), before + 1);
    assert.match(visit.publicCode, /^(RA|BS)-/);

    const primary = await orderTests(doctor, visit.ticketId, [FBC], "Fever for three days");
    assert.equal(primary.ticketCode, visit.publicCode);
    assert.equal(await ticketCount(service), before + 1);
    const minted = await service.from("visit_tickets").select("id").eq("payment_id", primary.paymentId);
    assert.equal(minted.data?.length ?? 0, 0);

    const hiddenQueue = await tech.rpc("lab_incoming_queue");
    assert.equal(JSON.stringify(hiddenQueue.data).includes(primary.orderId), false);

    const portalUnpaid = await amina.rpc("patient_lab_portal");
    const unpaidJson = JSON.stringify(portalUnpaid.data);
    assert.match(unpaidJson, /Awaiting payment/);
    assert.equal(unpaidJson.includes(SENTINEL), false);

    const cash = await doctor.rpc("begin_lab_payment", { p_order_id: primary.orderId, p_channel: "cash" });
    assert.ok(cash.error);
    assert.match(cash.error?.message ?? "", /cash/i);

    await confirmTestLabPayment({ paymentId: primary.paymentId, clientSecret: primary.clientSecret });
    await assert.rejects(
      () => confirmTestLabPayment({ paymentId: primary.paymentId, clientSecret: primary.clientSecret }),
      /already paid/,
    );
    assert.equal(await ticketCount(service), before + 1);

    const visible = await tech.rpc("lab_incoming_queue");
    const visibleJson = JSON.stringify(visible.data);
    assert.equal(visibleJson.includes(primary.orderId), true);
    assert.equal(visibleJson.includes("Fever for three days"), false);
    assert.match(visibleJson, /Amina Wanjiru/);
    const note = await tech.from("lab_orders").select("clinical_note").eq("id", primary.orderId);
    assert.ok(note.error);

    const reports = await tech.from("patient_reports").select("id, diagnosis, notes");
    assert.equal(reports.data?.length ?? 0, 0);
    const priceHack = await tech.from("lab_tests").update({ price_ksh: 50 }).eq("code", "fbc");
    assert.ok(priceHack.error);
    const direct = await doctor.from("lab_orders").insert({
      ticket_id: visit.ticketId,
      patient_id: AMINA,
      ordering_doctor_id: AMARA,
      department_code: "general-consultation",
      priority: "routine",
      amount_ksh: 500,
      status: "paid",
    });
    assert.ok(direct.error);

    const badIdentity = await tech.rpc("lab_confirm_identity", { p_order_id: primary.orderId, p_match: "Someone Else" });
    assert.ok(badIdentity.error);
    const identity = await tech.rpc("lab_confirm_identity", { p_order_id: primary.orderId, p_match: "Amina Wanjiru" });
    assert.equal(identity.error, null);
    const called = await tech.rpc("lab_call_patient", { p_order_id: primary.orderId });
    assert.match(String((called.data as { announcement?: string })?.announcement ?? ""), /Laboratory/);
    const sample = await tech.rpc("lab_collect_sample", { p_order_id: primary.orderId });
    assert.match(String((sample.data as { accession?: string })?.accession ?? ""), /^LAB-\d{8}-\d{4}$/);

    const queueAfter = await tech.rpc("lab_incoming_queue");
    const orders = ((queueAfter.data as { orders?: Array<{ id: string; items: Array<{ id: string }> }> }).orders ?? []);
    const itemId = orders.find((order) => order.id === primary.orderId)?.items[0]?.id;
    assert.ok(itemId);

    const first = await tech.rpc("lab_enter_result", {
      p_order_item_id: itemId,
      p_value: SENTINEL,
      p_unit: "x10^9/L",
      p_reference_range: "4.0–11.0",
      p_flag: "critical",
    });
    assert.equal((first.data as { version?: number })?.version, 1);
    const submitted = await tech.rpc("lab_submit_results", { p_order_id: primary.orderId });
    assert.equal((submitted.data as { status?: string })?.status, "pending_senior_approval");

    const returned = await senior.rpc("lab_senior_review", {
      p_order_id: primary.orderId,
      p_decision: "return",
      p_note: "Recheck the film",
    });
    assert.equal((returned.data as { status?: string })?.status, "correction_requested");
    const second = await tech.rpc("lab_enter_result", {
      p_order_item_id: itemId,
      p_value: CORRECTED,
      p_unit: "x10^9/L",
      p_reference_range: "4.0–11.0",
      p_flag: "critical",
    });
    assert.equal((second.data as { version?: number })?.version, 2);
    const versions = await tech.from("lab_results").select("version, value_text").eq("order_item_id", itemId).order("version");
    assert.deepEqual(
      (versions.data ?? []).map((row) => row.value_text),
      [SENTINEL, CORRECTED],
    );
    const overwrite = await tech.from("lab_results").update({ value_text: "hacked" }).eq("order_item_id", itemId).eq("version", 1);
    assert.ok(overwrite.error);

    const techApprove = await tech.rpc("lab_senior_review", { p_order_id: primary.orderId, p_decision: "approve", p_note: "" });
    assert.ok(techApprove.error);
    const resubmitted = await tech.rpc("lab_submit_results", { p_order_id: primary.orderId });
    assert.equal((resubmitted.data as { status?: string })?.status, "pending_senior_approval");
    const approved = await senior.rpc("lab_senior_review", { p_order_id: primary.orderId, p_decision: "approve", p_note: "" });
    assert.equal((approved.data as { status?: string })?.status, "released_to_doctor");

    const blocked = await amina.from("lab_results").select("value_text, flag");
    assert.equal(blocked.error, null);
    assert.equal((blocked.data ?? []).length, 0);
    const pendingPortal = JSON.stringify((await amina.rpc("patient_lab_portal")).data);
    assert.equal(pendingPortal.includes(CORRECTED), false);
    assert.match(pendingPortal, /Pending doctor review/);

    const offShift = await callum.rpc("doctor_lab_inbox");
    assert.equal(JSON.stringify(offShift.data).includes(primary.orderId), false);
    const shifted = await service.from("doctors").update({ on_shift: false }).eq("id", AMARA);
    assert.equal(shifted.error, null);
    const covering = await callum.rpc("doctor_lab_inbox");
    assert.equal(JSON.stringify(covering.data).includes(primary.orderId), true);
    const claim = await callum.rpc("doctor_claim_lab_review", { p_order_id: primary.orderId });
    assert.equal(claim.error, null);
    await service.from("doctors").update({ on_shift: true }).eq("id", AMARA);

    const alerts = await doctor.rpc("doctor_critical_alerts");
    const alertId = (alerts.data as Array<{ id: string; orderId: string }>).find((alert) => alert.orderId === primary.orderId)?.id;
    assert.ok(alertId);
    const ack = await doctor.rpc("doctor_acknowledge_critical", { p_alert_id: alertId });
    assert.equal(ack.error, null);
    const acked = await service.from("lab_critical_alerts").select("acknowledged_by").eq("id", alertId).single();
    assert.equal(acked.data?.acknowledged_by, AMARA);

    await service.rpc("call_ticket", { p_ticket_id: visit.ticketId, p_actor_id: AMARA_PROFILE });
    const consult = await doctor.rpc("transition_visit_ticket", { p_ticket_id: visit.ticketId, p_status: "in_consultation" });
    assert.equal(consult.error, null);
    for (let i = 0; i < 4; i += 1) await payVisit(amina);
    const priorQueue = await doctor.rpc("list_paid_ticket_queue", { p_department: "general-consultation" });
    const prior = (priorQueue.data as Array<{ public_code: string; status: string }>)
      .filter((row) => row.status === "waiting" && row.public_code !== visit.publicCode)
      .map((row) => row.public_code);
    assert.ok(prior.length >= 4);
    const placed = await doctor.rpc("doctor_approve_lab_call", { p_order_id: primary.orderId });
    assert.equal(placed.error, null);
    assert.equal((placed.data as { waitingAhead?: number }).waitingAhead, 3);
    assert.equal((placed.data as { position?: number }).position, 4);
    const queue = await doctor.rpc("list_paid_ticket_queue", { p_department: "general-consultation" });
    const waiting = (queue.data as Array<{ public_code: string; status: string }>)
      .filter((row) => row.status === "waiting")
      .map((row) => row.public_code);
    assert.equal(waiting.indexOf(visit.publicCode), 3);
    assert.deepEqual(waiting.slice(0, 3), prior.slice(0, 3));
    assert.deepEqual(waiting.slice(4), prior.slice(3));
    assert.equal(await ticketCount(service), before + 5);

    const adminResults = await admin.from("lab_results").select("id, value_text");
    assert.equal(adminResults.data?.length ?? 0, 0);
    const adminVitals = await admin.from("visit_vitals").select("id");
    assert.ok(adminVitals.error || (adminVitals.data ?? []).length === 0);
    const badPassword = await admin.rpc("admin_save_lab_test", {
      p_id: FBC,
      p_code: "fbc",
      p_name: "Full Blood Count (FBC / CBC)",
      p_price_ksh: 1100,
      p_active: true,
      p_caution: null,
      p_unit: "see report",
      p_reference_range: "Within laboratory reference intervals",
      p_password: "not-the-password",
    });
    assert.ok(badPassword.error);
    const saved = await admin.rpc("admin_save_lab_test", {
      p_id: FBC,
      p_code: "fbc",
      p_name: "Full Blood Count (FBC / CBC)",
      p_price_ksh: 1100,
      p_active: true,
      p_caution: null,
      p_unit: "see report",
      p_reference_range: "Within laboratory reference intervals",
      p_password: "DemoGura2026!",
    });
    assert.equal(saved.error, null);
    const restored = await admin.rpc("admin_save_lab_test", {
      p_id: FBC,
      p_code: "fbc",
      p_name: "Full Blood Count (FBC / CBC)",
      p_price_ksh: 1000,
      p_active: true,
      p_caution: null,
      p_unit: "see report",
      p_reference_range: "Within laboratory reference intervals",
      p_password: "DemoGura2026!",
    });
    assert.equal(restored.error, null);
    const labPrice = await tech.rpc("admin_save_lab_test", {
      p_id: FBC,
      p_code: "fbc",
      p_name: "Full Blood Count (FBC / CBC)",
      p_price_ksh: 500,
      p_active: true,
      p_password: "gura-lab-demo",
    });
    assert.ok(labPrice.error);

    const conclusion = "The blood count is high. Drink fluids and return if the fever continues.";
    const released = await doctor.rpc("doctor_release_lab_results", {
      p_order_id: primary.orderId,
      p_conclusion: conclusion,
    });
    assert.equal((released.data as { status?: string })?.status, "released_to_patient");
    const sms = await service.from("ticket_sms_jobs").select("kind, body").eq("lab_order_id", primary.orderId);
    assert.equal(sms.data?.length, 1);
    assert.equal(sms.data?.[0]?.kind, "results_ready");
    assert.match(String(sms.data?.[0]?.body), /\/patient\/results/);
    assert.equal(String(sms.data?.[0]?.body).includes(CORRECTED), false);

    const readable = await amina.from("lab_results").select("value_text, flag");
    assert.equal(readable.error, null);
    assert.ok((readable.data ?? []).some((row) => row.value_text === CORRECTED && row.flag === "critical"));
    const releasedPortal = JSON.stringify((await amina.rpc("patient_lab_portal")).data);
    assert.equal(releasedPortal.includes(CORRECTED), true);
    assert.equal(releasedPortal.includes(conclusion), true);

    const patientOrder = await orderTests(doctor, visit.ticketId, [RBS]);
    const patientPay = await amina.rpc("begin_lab_payment", { p_order_id: patientOrder.orderId, p_channel: "patient_portal" });
    assert.equal(patientPay.error, null);
    const patientCheckout = patientPay.data as Checkout;
    await confirmTestLabPayment({ paymentId: patientCheckout.paymentId, clientSecret: patientCheckout.clientSecret });

    const receptionOrder = await orderTests(doctor, visit.ticketId, [RBS]);
    const receptionPay = await staff.rpc("begin_lab_payment", { p_order_id: receptionOrder.orderId, p_channel: "reception" });
    assert.equal(receptionPay.error, null);
    const receptionCheckout = receptionPay.data as Checkout;
    await confirmTestLabPayment({ paymentId: receptionCheckout.paymentId, clientSecret: receptionCheckout.clientSecret });

    const paybillOrder = await orderTests(doctor, visit.ticketId, [RBS]);
    const stillHidden = await tech.rpc("lab_incoming_queue");
    assert.equal(JSON.stringify(stillHidden.data).includes(paybillOrder.orderId), false);
    const session = await amina.auth.getSession();
    const token = session.data.session?.access_token ?? "";
    const request = new Request("http://127.0.0.1/api/payments/lab-paybill", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const paybill = await confirmLabPaybill(request, paybillOrder.orderId);
    assert.equal(paybill.status, "paid");
    assert.equal(paybill.ticketCode, visit.publicCode);
    const shown = await tech.rpc("lab_incoming_queue");
    const shownIds = JSON.stringify(shown.data);
    assert.equal(shownIds.includes(patientOrder.orderId), true);
    assert.equal(shownIds.includes(receptionOrder.orderId), true);
    assert.equal(shownIds.includes(paybillOrder.orderId), true);
    assert.equal(await ticketCount(service), before + 5);

    const seniorOrder = await orderTests(doctor, visit.ticketId, [RBS]);
    await confirmTestLabPayment({ paymentId: seniorOrder.paymentId, clientSecret: seniorOrder.clientSecret });
    await senior.rpc("lab_confirm_identity", { p_order_id: seniorOrder.orderId, p_match: "1979-02-08" });
    await senior.rpc("lab_collect_sample", { p_order_id: seniorOrder.orderId });
    const seniorQueue = await senior.rpc("lab_incoming_queue");
    const seniorItem = ((seniorQueue.data as { orders: Array<{ id: string; items: Array<{ id: string }> }> }).orders)
      .find((order) => order.id === seniorOrder.orderId)?.items[0]?.id;
    assert.ok(seniorItem);
    await senior.rpc("lab_enter_result", {
      p_order_item_id: seniorItem,
      p_value: "5.4",
      p_unit: "mmol/L",
      p_reference_range: "3.9–7.8",
      p_flag: "normal",
    });
    const forwarded = await senior.rpc("lab_submit_results", { p_order_id: seniorOrder.orderId });
    assert.equal((forwarded.data as { status?: string })?.status, "released_to_doctor");
    const audit = await service.from("audit_log").select("action, actor_id").eq("target_id", seniorOrder.orderId).eq("action", "lab.senior_forwarded");
    assert.equal(audit.data?.length, 1);
    assert.ok(audit.data?.[0]?.actor_id);

    const adminOrders = await admin.from("lab_orders").select("id, status, amount_ksh").eq("id", primary.orderId);
    assert.equal(adminOrders.data?.length, 1);
    const adminNote = await admin.from("lab_orders").select("clinical_note").eq("id", primary.orderId);
    assert.ok(adminNote.error);
    assert.equal(CALLUM.length > 0, true);
  } finally {
    await service.from("doctors").update({ on_shift: true }).eq("id", AMARA);
    await service.from("doctors").update({ on_shift: true, department_code: "general-consultation" }).eq("id", CALLUM);
    if (mode === undefined) delete process.env["GURA_PAYMENT_MODE"];
    else process.env["GURA_PAYMENT_MODE"] = mode;
    if (nodeEnv === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = nodeEnv;
  }
});
