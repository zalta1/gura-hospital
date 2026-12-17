import assert from "node:assert/strict";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import test from "node:test";
import { boothDeviceKey, callPaidTicket, lookupBoothPatient, payBoothVisit } from "./booth.server.ts";
import { confirmTestVisitPayment } from "../payments/settle.server.ts";

const AMINA = "20000000-0000-0000-0000-000000000001";
const AMARA = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const GENERAL = "71000000-0000-0000-0000-000000000001";
const PAEDS = "71000000-0000-0000-0000-000000000004";
const PHONE = "+254701007919";
const NATIONAL_ID = "30000001";
const CHILD_PHONE = "+254711222001";
const ADULT_PHONE = "+254711222002";
const RATE_PHONE = "+254711222099";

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

test("production refuses the seeded booth device key", () => {
  const nodeEnv = process.env["NODE_ENV"];
  const key = process.env["GURA_BOOTH_DEVICE_KEY"];
  process.env["NODE_ENV"] = "production";
  delete process.env["GURA_BOOTH_DEVICE_KEY"];
  assert.throws(() => boothDeviceKey(), /not available/);
  process.env["GURA_BOOTH_DEVICE_KEY"] = "gura-booth-local-demo";
  assert.throws(() => boothDeviceKey(), /not available/);
  if (nodeEnv === undefined) delete process.env["NODE_ENV"];
  else process.env["NODE_ENV"] = nodeEnv;
  if (key === undefined) delete process.env["GURA_BOOTH_DEVICE_KEY"];
  else process.env["GURA_BOOTH_DEVICE_KEY"] = key;
});

test("booth walk-in, short tickets, queue, privacy, and no enumeration", async (t) => {
  const env = requiredEnv();
  if (!env) {
    t.skip("SUPABASE_URL, anon key, and service role key are required");
    return;
  }
  const mode = process.env["GURA_PAYMENT_MODE"];
  const nodeEnv = process.env["NODE_ENV"];
  process.env["GURA_PAYMENT_MODE"] = "test";
  process.env["NODE_ENV"] = "test";

  try {
    const service = client(env.url, env.service);
    const anon = client(env.url, env.anon);
    const amina = await signIn(env.url, env.anon, "amina.wanjiru@patient.example", "GuraPatient2026!");
    const doctor = await signIn(env.url, env.anon, "doctor@gura.example", "gura-demo-2026");
    const admin = await signIn(env.url, env.anon, "admin@gurahospital.demo", "DemoGura2026!");
    const staff = await signIn(env.url, env.anon, "priya.nair@gura.example", "gura-staff-demo");
    const { data: doctorUser } = await doctor.auth.getUser();
    const doctorActor = doctorUser.user?.id;
    assert.ok(doctorActor);

    const before = await service.from("patients").select("full_name, phone, dob").eq("id", AMINA).single();
    assert.equal(before.data?.full_name, "Amina Wanjiru");
    assert.equal(before.data?.phone, PHONE);

    const denied = await anon.rpc("booth_lookup_patient", {
      p_device_key: "gura-booth-local-demo",
      p_relationship: "myself",
      p_phone: PHONE,
      p_national_id: NATIONAL_ID,
      p_full_name: null,
    });
    assert.ok(denied.error, "anonymous clients cannot look up a patient at the booth");
    const patientDenied = await amina.rpc("booth_register_patient", {
      p_device_key: "gura-booth-local-demo",
      p_relationship: "child",
      p_full_name: "Fake Child",
      p_dob: "2018-01-01",
      p_phone: CHILD_PHONE,
      p_national_id: null,
      p_guardian_national_id: null,
    });
    assert.ok(patientDenied.error, "a signed-in patient cannot register a chart from the browser");

    const matched = await lookupBoothPatient({
      relationship: "myself",
      phone: "0701007919",
      nationalId: NATIONAL_ID,
    });
    assert.equal(matched.matched, true);
    assert.equal(matched.maskedName, "Amina W.");
    assert.equal(matched.accountActivated, true);
    assert.equal(JSON.stringify(matched).includes("Amina Wanjiru"), false);
    assert.equal(JSON.stringify(matched).includes(AMINA), false);
    assert.ok(matched.lookupToken);

    const wrongId = await lookupBoothPatient({ relationship: "myself", phone: PHONE, nationalId: "99999999" });
    const unknown = await lookupBoothPatient({
      relationship: "myself",
      phone: "+254799000111",
      nationalId: "99999999",
    });
    assert.deepEqual(wrongId, unknown);
    assert.equal(wrongId.matched, false);
    assert.equal(wrongId.limited, false);
    assert.equal(wrongId.maskedName, null);
    assert.equal(wrongId.lookupToken, null);
    assert.equal(wrongId.message, unknown.message);
    assert.equal(JSON.stringify(wrongId).includes("Amina"), false);

    const tariffs = await service.from("visit_tariffs").select("code, amount_ksh, department_code").eq("active", true);
    const codes = new Set((tariffs.data ?? []).map((row) => row.code));
    for (const code of [
      "general-consultation",
      "follow-up",
      "paediatrics",
      "maternal",
      "dental",
      "eye",
      "ent",
      "orthopaedics",
      "cardiology",
      "dermatology",
      "mental-health",
      "specialist-consultation",
    ]) {
      assert.equal(codes.has(code), true, code);
    }
    const general = (tariffs.data ?? []).find((row) => row.code === "general-consultation");
    const paeds = (tariffs.data ?? []).find((row) => row.code === "paediatrics");
    assert.equal(general?.amount_ksh, 1500);
    assert.equal(paeds?.amount_ksh, 2000);

    const child = await payBoothVisit({
      tariffId: PAEDS,
      registration: {
        relationship: "child",
        fullName: "Asha Wanjiru",
        dob: "2018-04-02",
        phone: CHILD_PHONE,
        guardianNationalId: "445566",
      },
    });
    assert.match(child.publicCode, /^BS-\d{3,}$/);
    assert.equal(child.channel, "walk_in");
    assert.equal(child.accountActivated, false);
    assert.equal(child.dependent, true);
    assert.equal(child.relationship, "child");
    assert.equal(child.patientName, "Asha Wanjiru");

    const { data: childRow } = await service
      .from("patients")
      .select("id, full_name, dob, phone, profile_id")
      .eq("phone", CHILD_PHONE)
      .eq("full_name", "Asha Wanjiru")
      .single();
    assert.equal(childRow?.profile_id, null);
    assert.equal(childRow?.dob, "2018-04-02");
    const { data: childTicket } = await service
      .from("visit_tickets")
      .select("status, channel")
      .eq("public_code", child.publicCode)
      .single();
    assert.equal(childTicket?.status, "waiting");
    assert.notEqual(childTicket?.status, "on_hold");
    const { data: childQueue } = await service
      .from("queue_entries")
      .select("department_code, channel, status, dependent, relationship")
      .eq("patient_id", childRow?.id)
      .single();
    assert.equal(childQueue?.department_code, "paediatrics");
    assert.equal(childQueue?.channel, "walk_in");
    assert.equal(childQueue?.status, "waiting");
    assert.equal(childQueue?.dependent, true);

    const { data: guardian } = await service
      .from("patient_guardians")
      .select("national_id_hash, relationship")
      .eq("patient_id", childRow?.id)
      .single();
    assert.equal(guardian?.relationship, "child");
    assert.equal(String(guardian?.national_id_hash).includes("445566"), false);
    assert.match(String(guardian?.national_id_hash), /^\$2[aby]\$/);

    const { data: sms } = await service.from("simulator_sms_outbox").select("body, phone").eq("phone", CHILD_PHONE);
    assert.equal((sms ?? []).some((row) => String(row.body).includes(child.publicCode)), true);

    const sibling = await payBoothVisit({
      tariffId: GENERAL,
      registration: {
        relationship: "sister",
        fullName: "Zawadi Wanjiru",
        dob: "2016-02-02",
        phone: CHILD_PHONE,
      },
    });
    assert.match(sibling.publicCode, /^BS-\d{3,}$/);
    assert.notEqual(sibling.publicCode, child.publicCode);
    const { data: ashaAfter } = await service.from("patients").select("full_name, dob").eq("id", childRow?.id).single();
    assert.equal(ashaAfter?.full_name, "Asha Wanjiru");
    assert.equal(ashaAfter?.dob, "2018-04-02");

    const foundChild = await lookupBoothPatient({
      relationship: "child",
      phone: CHILD_PHONE,
      fullName: "asha wanjiru",
    });
    assert.equal(foundChild.matched, true);
    assert.equal(foundChild.maskedName, "Asha W.");
    assert.equal(JSON.stringify(foundChild).includes("Asha Wanjiru"), false);

    const adultsBefore = await service.from("patients").select("id", { count: "exact", head: true }).eq("phone", ADULT_PHONE);
    await assert.rejects(
      () =>
        payBoothVisit({
          tariffId: GENERAL,
          registration: {
            relationship: "myself",
            fullName: "Adult Without",
            dob: "1990-01-01",
            phone: ADULT_PHONE,
          },
        }),
      /Check the name/,
    );
    const adultsAfter = await service.from("patients").select("id", { count: "exact", head: true }).eq("phone", ADULT_PHONE);
    assert.equal(adultsAfter.count ?? 0, adultsBefore.count ?? 0);

    await payBoothVisit({
      tariffId: GENERAL,
      registration: {
        relationship: "child",
        fullName: "Amina Wanjiru",
        dob: "2015-01-01",
        phone: PHONE,
      },
    });
    const after = await service.from("patients").select("full_name, phone, dob").eq("id", AMINA).single();
    assert.equal(after.data?.full_name, before.data?.full_name);
    assert.equal(after.data?.phone, before.data?.phone);
    assert.equal(after.data?.dob, before.data?.dob);

    const started = await amina.rpc("begin_visit_checkout", {
      p_tariff_id: GENERAL,
      p_phone: PHONE,
      p_national_id: NATIONAL_ID,
    });
    assert.equal(started.error, null);
    const online = await confirmTestVisitPayment({
      paymentId: started.data?.[0]?.payment_id as string,
      clientSecret: started.data?.[0]?.client_secret as string,
    });
    assert.match(online.publicCode, /^RA-\d{3,}$/);
    assert.equal(online.channel, "online");
    const { data: onlineQueue } = await service
      .from("queue_entries")
      .select("channel, status, department_code")
      .eq("ticket_id", online.ticketId)
      .single();
    assert.equal(onlineQueue?.channel, "online");
    assert.equal(onlineQueue?.status, "waiting");
    assert.equal(onlineQueue?.department_code, "general-consultation");

    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
    const { data: sequences } = await service.from("ticket_daily_sequences").select("channel, service_date, last_value");
    assert.equal(sequences?.some((row) => row.channel === "online" && row.service_date === today && Number(row.last_value) >= 1), true);
    assert.equal(sequences?.some((row) => row.channel === "walk_in" && row.service_date === today && Number(row.last_value) >= 2), true);
    const walkInNumbers = [child.publicCode, sibling.publicCode].map((code) => Number(code.slice(3)));
    assert.equal(walkInNumbers[1]! > walkInNumbers[0]!, true);

    const queue = await doctor.rpc("list_paid_ticket_queue", { p_department: null });
    assert.equal(queue.error, null);
    const rows = (queue.data ?? []) as Array<{
      public_code: string;
      patient_name: string;
      dependent: boolean;
      relationship: string;
      channel: string;
    }>;
    const walkIn = rows.find((row) => row.public_code === child.publicCode);
    const onlineRow = rows.find((row) => row.public_code === online.publicCode);
    assert.equal(walkIn?.patient_name, "Asha Wanjiru");
    assert.equal(walkIn?.dependent, true);
    assert.equal(walkIn?.relationship, "child");
    assert.equal(walkIn?.channel, "walk_in");
    assert.equal(onlineRow?.channel, "online");
    const filtered = await doctor.rpc("list_paid_ticket_queue", { p_department: "paediatrics" });
    const filteredRows = (filtered.data ?? []) as Array<{ public_code: string }>;
    assert.equal(filteredRows.some((row) => row.public_code === online.publicCode), false);
    assert.equal(filteredRows.some((row) => row.public_code === child.publicCode), true);
    const adminQueue = await admin.rpc("list_paid_ticket_queue", { p_department: null });
    assert.ok(adminQueue.error, "an admin cannot read the named ticket queue");

    const directStatus = await doctor.from("visit_tickets").update({ status: "called" }).eq("public_code", child.publicCode);
    assert.ok(directStatus.error, "a doctor cannot update a ticket status directly");
    const skipped = await doctor.rpc("transition_visit_ticket", {
      p_ticket_id: child.ticketId,
      p_status: "completed",
    });
    assert.ok(skipped.error, "a waiting ticket cannot jump to completed");

    const { data: patientActor } = await amina.auth.getUser();
    const calledByPatient = await service.rpc("call_ticket", {
      p_ticket_id: child.ticketId,
      p_actor_id: patientActor.user?.id,
    });
    assert.ok(calledByPatient.error, "a patient actor cannot call a ticket");
    const called = await callPaidTicket({ ticketId: child.ticketId, actorId: doctorActor });
    assert.equal(called.status, "called");
    assert.match(called.announcement, new RegExp(`Announce ${child.publicCode}`));
    const { data: calledRow } = await service.from("visit_tickets").select("status").eq("id", child.ticketId).single();
    assert.equal(calledRow?.status, "called");
    const { data: events } = await service
      .from("ticket_events")
      .select("event_type, detail")
      .eq("ticket_id", child.ticketId)
      .eq("event_type", "speaker_announcement");
    assert.equal((events ?? []).length > 0, true);
    const { data: calledSms } = await service.from("simulator_sms_outbox").select("body").eq("phone", CHILD_PHONE);
    assert.equal(
      (calledSms ?? []).some((row) => String(row.body).includes("will be called shortly") && String(row.body).includes(child.publicCode)),
      true,
    );

    const consulting = await doctor.rpc("transition_visit_ticket", {
      p_ticket_id: child.ticketId,
      p_status: "in_consultation",
    });
    assert.equal(consulting.error, null);
    assert.equal(consulting.data?.[0]?.status, "in_consultation");

    const vitals = await doctor.rpc("record_visit_vitals", {
      p_ticket_id: child.ticketId,
      p_temperature_c: 36.8,
      p_pulse_bpm: 88,
      p_systolic_bp: 110,
      p_diastolic_bp: 70,
      p_notes: "secret-vitals-note",
    });
    assert.equal(vitals.error, null);
    const staffVitals = await staff.rpc("record_visit_vitals", {
      p_ticket_id: online.ticketId,
      p_spo2_percent: 98,
    });
    assert.equal(staffVitals.error, null);
    const patientVitals = await amina.rpc("record_visit_vitals", {
      p_ticket_id: child.ticketId,
      p_pulse_bpm: 90,
    });
    assert.ok(patientVitals.error, "a patient cannot record vitals");

    const draft = await service
      .from("patient_reports")
      .insert({
        patient_id: AMINA,
        doctor_id: AMARA,
        diagnosis: "Booth private diagnosis",
        notes: "Booth private notes",
        vitals: { bp: "120/80" },
        ai_drafted: true,
        approved_by_doctor: true,
      })
      .select("id, approved_by_doctor")
      .single();
    assert.equal(draft.data?.approved_by_doctor, false);
    const adminReport = await admin.from("patient_reports").select("diagnosis, notes, vitals").eq("id", draft.data?.id as string);
    assert.equal(adminReport.data?.length ?? 0, 0);
    const adminVitals = await admin.from("visit_vitals").select("notes, temperature_c").eq("ticket_id", child.ticketId);
    assert.equal(adminVitals.data?.length ?? 0, 0);
    const adminReadVitals = await admin.rpc("list_ticket_vitals", { p_ticket_id: child.ticketId });
    assert.ok(adminReadVitals.error, "an admin cannot read vitals through the clinical function");
    const owning = await doctor.from("patient_reports").select("diagnosis").eq("id", draft.data?.id as string);
    assert.equal(owning.data?.[0]?.diagnosis, "Booth private diagnosis");
    const summary = await admin.rpc("admin_operations_summary");
    assert.equal(summary.error, null);
    const summaryText = JSON.stringify(summary.data);
    assert.equal(summaryText.includes("Booth private diagnosis"), false);
    assert.equal(summaryText.includes("secret-vitals-note"), false);
    assert.equal(summaryText.includes("Asha Wanjiru"), false);
    assert.equal(typeof summary.data, "object");
    const doctorSummary = await doctor.rpc("admin_operations_summary");
    assert.ok(doctorSummary.error, "a doctor does not get the admin operations summary");

    let limited = false;
    for (let attempt = 0; attempt < 9; attempt += 1) {
      const result = await lookupBoothPatient({
        relationship: "myself",
        phone: RATE_PHONE,
        nationalId: "12345678",
      });
      assert.equal(result.maskedName, null);
      assert.equal(JSON.stringify(result).includes(RATE_PHONE), false);
      if (attempt < 8) {
        assert.equal(result.limited, false);
        assert.equal(result.message, wrongId.message);
      } else {
        limited = result.limited;
        assert.equal(result.message, "Please wait a moment and try again.");
      }
    }
    assert.equal(limited, true);

    const forgedAudit = await admin.from("audit_log").insert({ action: "forged.by.admin" });
    assert.ok(forgedAudit.error, "an admin still cannot insert an audit row");
  } finally {
    if (mode === undefined) delete process.env["GURA_PAYMENT_MODE"];
    else process.env["GURA_PAYMENT_MODE"] = mode;
    if (nodeEnv === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = nodeEnv;
  }
});
