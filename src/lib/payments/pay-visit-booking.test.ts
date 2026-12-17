import assert from "node:assert/strict";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import test from "node:test";
import { confirmTestVisitPayment } from "./settle.server.ts";

const AMINA = "20000000-0000-0000-0000-000000000001";
const GENERAL = "71000000-0000-0000-0000-000000000001";
const PAEDS = "71000000-0000-0000-0000-000000000004";
const PHONE = "+254701007919";
const NATIONAL_ID = "30000001";
const SLOT = "2027-06-15T09:30:00+03:00";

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

test("online booking keeps the payer chart, routes the clinic, and stores the visit time", async (t) => {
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
  const amina = await signIn(env.url, env.anon, "amina.wanjiru@patient.example", "GuraPatient2026!");
  const doctor = await signIn(env.url, env.anon, "doctor@gura.example", "gura-demo-2026");

  try {
    const before = await service.from("patients").select("full_name, dob, phone, profile_id").eq("id", AMINA).single();
    assert.equal(before.error, null);
    assert.equal(before.data?.full_name, "Amina Wanjiru");

    const early = await amina.rpc("begin_visit_checkout", {
      p_tariff_id: GENERAL,
      p_phone: PHONE,
      p_national_id: NATIONAL_ID,
      p_scheduled_visit_at: "2027-06-15T07:00:00+03:00",
    });
    assert.match(early.error?.message ?? "", /08:00/);

    const past = await amina.rpc("begin_visit_checkout", {
      p_tariff_id: GENERAL,
      p_phone: PHONE,
      p_national_id: NATIONAL_ID,
      p_scheduled_visit_at: "2020-01-06T09:00:00+03:00",
    });
    assert.ok(past.error);

    const adult = await amina.rpc("begin_visit_checkout", {
      p_tariff_id: GENERAL,
      p_phone: PHONE,
      p_national_id: NATIONAL_ID,
      p_relationship: "sister",
      p_treated_name: "Fatuma Juma",
      p_treated_dob: "1990-03-02",
      p_scheduled_visit_at: SLOT,
    });
    assert.match(adult.error?.message ?? "", /national ID/);

    const started = await amina.rpc("begin_visit_checkout", {
      p_tariff_id: PAEDS,
      p_phone: PHONE,
      p_national_id: NATIONAL_ID,
      p_relationship: "child",
      p_treated_name: "Asha Wanjiru",
      p_treated_dob: "2018-04-02",
      p_scheduled_visit_at: SLOT,
    });
    assert.equal(started.error, null);
    const row = (Array.isArray(started.data) ? started.data[0] : started.data) as {
      payment_id: string;
      client_secret: string;
      tariff_name: string;
    };
    assert.match(row.tariff_name, /Paediatrics/);
    const ticket = await confirmTestVisitPayment({ paymentId: row.payment_id, clientSecret: row.client_secret });
    assert.match(ticket.publicCode, /^RA-/);
    assert.equal(ticket.relationship, "child");
    assert.equal(ticket.dependent, true);
    assert.equal(ticket.patientName, "Asha Wanjiru");
    assert.equal(new Date(ticket.scheduledVisitAt ?? "").toISOString(), new Date(SLOT).toISOString());

    const after = await service.from("patients").select("full_name, dob, phone, profile_id").eq("id", AMINA).single();
    assert.deepEqual(after.data, before.data);

    const stored = await service.from("visit_tickets").select("patient_id, relationship, dependent, scheduled_visit_at, tariff_id").eq("public_code", ticket.publicCode).single();
    const child = await service.from("patients").select("id, full_name, dob, profile_id").eq("id", stored.data?.patient_id ?? "").single();
    assert.equal(child.data?.profile_id ?? null, null);
    assert.equal(child.data?.full_name, "Asha Wanjiru");
    assert.notEqual(child.data?.id, AMINA);
    assert.equal(child.data?.dob, "2018-04-02");
    assert.equal(stored.data?.patient_id, child.data?.id);
    assert.equal(stored.data?.relationship, "child");
    assert.equal(stored.data?.dependent, true);
    assert.equal(stored.data?.tariff_id, PAEDS);

    const overwrite = await amina.from("visit_tickets").update({ scheduled_visit_at: "2027-06-16T10:00:00+03:00" }).eq("public_code", ticket.publicCode);
    assert.ok(overwrite.error);

    const queue = await doctor.rpc("list_paid_ticket_queue", { p_department: "paediatrics" });
    const listed = (queue.data as Array<{ public_code: string; patient_name: string; department_code: string; scheduled_visit_at: string; relationship: string }>).find(
      (item) => item.public_code === ticket.publicCode,
    );
    assert.ok(listed);
    assert.equal(listed?.patient_name, "Asha Wanjiru");
    assert.equal(listed?.department_code, "paediatrics");
    assert.equal(listed?.relationship, "child");
    assert.equal(new Date(listed?.scheduled_visit_at ?? "").toISOString(), new Date(SLOT).toISOString());

    const mine = await amina.rpc("begin_visit_checkout", {
      p_tariff_id: GENERAL,
      p_phone: PHONE,
      p_national_id: NATIONAL_ID,
      p_relationship: "myself",
      p_scheduled_visit_at: "2027-06-16T08:00:00+03:00",
    });
    assert.equal(mine.error, null);
    const mineRow = (Array.isArray(mine.data) ? mine.data[0] : mine.data) as { payment_id: string; client_secret: string; tariff_name: string };
    assert.match(mineRow.tariff_name, /General Consultation/);
    const own = await confirmTestVisitPayment({ paymentId: mineRow.payment_id, clientSecret: mineRow.client_secret });
    assert.equal(own.patientName, "Amina Wanjiru");
    assert.equal(own.dependent, false);
    const ownTicket = await service.from("visit_tickets").select("patient_id, scheduled_visit_at").eq("public_code", own.publicCode).single();
    assert.equal(ownTicket.data?.patient_id, AMINA);
    assert.ok(ownTicket.data?.scheduled_visit_at);
  } finally {
    if (mode === undefined) delete process.env["GURA_PAYMENT_MODE"];
    else process.env["GURA_PAYMENT_MODE"] = mode;
    if (nodeEnv === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = nodeEnv;
  }
});
