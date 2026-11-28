/**
 * Gura Care demo-store behaviour tests: npm run test:trackb
 * Covers the core demo flows from the build-structure PDF (§1, §5, §9).
 */
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";

// Minimal browser shim so the store persists between calls like it does in the app.
const storage = new Map<string, string>();
(globalThis as Record<string, unknown>)["window"] = {
  localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  },
  addEventListener: () => {},
  dispatchEvent: () => true,
};

const store = await import("./local-store");
const { classifyReply } = await import("./reply-rules");
const { evaluateRiskFlags } = await import("./risk-rules");

beforeEach(async () => {
  await store.resetDemo();
});

describe("reply triage (routing, not diagnosis)", () => {
  test("red flags in English, Swahili and Spanish are emergencies", () => {
    for (const text of [
      "I have chest pain",
      "Siwezi kupumua",
      "No puedo respirar",
    ]) {
      const c = classifyReply(text);
      assert.equal(c.intent, "emergency", text);
      assert.equal(c.redFlag, true, text);
    }
  });
  test("concerns, bookings, stop, positive and questions", () => {
    assert.equal(classifyReply("I am still feeling dizzy").intent, "concern");
    assert.equal(classifyReply("Bado ninahisi kizunguzungu").intent, "concern");
    assert.equal(classifyReply(" 1 ").intent, "book");
    assert.equal(classifyReply("STOP").intent, "stop");
    assert.equal(
      classifyReply("Feeling much better, thank you").intent,
      "update",
    );
    assert.equal(
      classifyReply("Can I take ibuprofen with my new tablets?").intent,
      "question",
    );
    assert.equal(classifyReply("no pain today, thanks").intent, "update");
  });
});

describe("camp risk flags", () => {
  test("flags at or above placeholder thresholds and labels them for nurse review", () => {
    assert.deepEqual(
      evaluateRiskFlags({ systolic: 120, diastolic: 80, glucose: 100 }).map(
        (f) => f.code,
      ),
      [],
    );
    const flags = evaluateRiskFlags({
      systolic: 140,
      diastolic: 70,
      glucose: 200,
    });
    assert.deepEqual(
      flags.map((f) => f.code),
      ["bp", "glucose"],
    );
    assert.ok(
      flags.every((f) => !/diagnos|hypertension|diabetes/i.test(f.label)),
    );
  });
});

describe("B1 discharge follow-up", () => {
  test("core demo: start journey → Swahili message → 'dizzy' reply → nurse alert", async () => {
    const journey = await store.startDischargeJourney("tb-apt-06");
    const detail = await store.getJourney(journey.id);
    assert.ok(detail);
    assert.equal(detail.steps.length, 3);
    assert.equal(detail.steps.filter((s) => s.status === "sent").length, 1);
    assert.equal(detail.messages.length, 1);
    assert.match(detail.messages[0]!.body, /^Habari Fatuma/);

    const r = await store.receiveInboundReply(
      journey.id,
      "Bado ninahisi kizunguzungu",
    );
    assert.equal(r.alert?.severity, "high");
    assert.equal(r.autoReply?.status, "sent");
    assert.match(r.autoReply!.body, /Muuguzi/);
    const alerts = await store.listAlerts();
    assert.equal(
      alerts[0]?.id,
      r.alert?.id,
      "new alert is surfaced in the inbox",
    );
  });

  test("outreach is blocked without consent, and duplicates are refused", async () => {
    await assert.rejects(store.startDischargeJourney("tb-apt-05"), /consent/i);
    await assert.rejects(
      store.startDischargeJourney("tb-apt-01"),
      /already exists/i,
    );
  });

  test("red flag sends the fixed emergency instruction, raises an emergency alert and pauses the journey", async () => {
    const r = await store.receiveInboundReply(
      "tb-jrn-01",
      "Nina maumivu ya kifua",
    );
    assert.equal(r.alert?.severity, "emergency");
    assert.match(r.autoReply!.body, /911/);
    assert.equal(r.draft, null, "no AI-generated advice");
    assert.equal(
      (await store.getJourney("tb-jrn-01"))?.journey.status,
      "paused",
    );
  });

  test("free-form question becomes a draft; nothing is sent until staff approve", async () => {
    const r = await store.receiveInboundReply(
      "tb-jrn-01",
      "Je, naweza kula chakula cha kawaida?",
    );
    assert.equal(r.autoReply, null);
    assert.equal(r.draft?.status, "draft");
    const approved = await store.approveDraft(r.draft!.id, "Edited by nurse");
    assert.equal(approved.status, "sent");
    assert.equal(approved.body, "Edited by nurse");
    await assert.rejects(
      store.approveDraft(r.draft!.id, "again"),
      /already been handled/,
    );
  });

  test("STOP withdraws consent, stops the journey and blocks staff messages", async () => {
    await store.receiveInboundReply("tb-jrn-02", "STOP");
    const d = await store.getJourney("tb-jrn-02");
    assert.equal(d?.patient.consent, "withdrawn");
    assert.equal(d?.journey.status, "stopped");
    assert.ok(d?.steps.every((s) => s.status !== "pending"));
    await assert.rejects(
      store.sendStaffMessage("tb-jrn-02", "Hello"),
      /withdrawn/i,
    );
    await assert.rejects(store.approveDraft("tb-msg-0206", "x"), /withdrawn/i);
  });

  test("keypad 2 requests a nurse callback; 9 opts out", async () => {
    const two = await store.pressKeypad("tb-jrn-01", "2");
    assert.equal(two.alert?.severity, "medium");
    await store.pressKeypad("tb-jrn-01", "9");
    assert.equal(
      (await store.getJourney("tb-jrn-01"))?.journey.status,
      "stopped",
    );
  });

  test("dashboard KPIs reflect the store", async () => {
    const before = await store.getOutreachDashboard();
    await store.receiveInboundReply("tb-jrn-01", "I am still feeling dizzy");
    const after = await store.getOutreachDashboard();
    assert.equal(after.kpis.patientReplies, before.kpis.patientReplies + 1);
    assert.equal(after.kpis.openAlerts, before.kpis.openAlerts + 1);
    assert.equal(after.trend.length, 14);
  });
});

describe("B3 camp follow-up", () => {
  test("outreach only contacts consented attendees; funnel and call list update", async () => {
    const before = await store.getCampFunnel("tb-camp-01");
    assert.deepEqual(before, {
      attended: 6,
      consented: 5,
      reached: 4,
      replied: 2,
      booked: 1,
      lost: 1,
    });

    const r = await store.startCampOutreach("tb-camp-01");
    assert.equal(
      r.started,
      1,
      "only Carlos was consented and not yet contacted",
    );
    assert.equal(r.skippedNoConsent, 1);
    const after = await store.getCampFunnel("tb-camp-01");
    assert.equal(after.reached, 5);

    const calls = await store.getCampCallList("tb-camp-01");
    assert.deepEqual(calls.map((c) => c.patient.ref).sort(), [
      "GH-3101",
      "GH-3105",
      "GH-3106",
    ]);
    const carlos = calls.find((c) => c.patient.ref === "GH-3106");
    assert.equal(carlos?.attempts, 1);

    const reply = await store.receiveInboundReply(carlos!.journeyId!, "1");
    assert.equal(reply.alert?.severity, "low");
    assert.equal((await store.getCampFunnel("tb-camp-01")).booked, 2);
  });

  test("check-in evaluates flags; no-consent attendees are never contacted", async () => {
    const camp = await store.createCamp({
      name: "Test Camp",
      code: "tst-1",
      location: "Hall",
      heldOn: "2026-12-01",
    });
    assert.equal(camp.code, "TST-1");
    await assert.rejects(
      store.createCamp({
        name: "Dup",
        code: "TST-1",
        location: "x",
        heldOn: "2026-12-01",
      }),
      /in use/,
    );
    const a = await store.checkInAttendee(camp.id, {
      displayName: "Test Person",
      phone: "+1 555 0199",
      language: "es",
      consent: false,
      systolic: 150,
      diastolic: 95,
      glucose: null,
    });
    assert.equal(a.outreachStatus, "no_consent");
    assert.equal(a.riskFlags[0]?.code, "bp");
    assert.equal((await store.startCampOutreach(camp.id)).started, 0);
  });

  test("declined call leaves the call list and counts as lost", async () => {
    await store.recordCallOutcome("tb-att-01", "declined", "Priya Nair");
    const calls = await store.getCampCallList("tb-camp-01");
    assert.ok(!calls.some((c) => c.attendeeId === "tb-att-01"));
    assert.equal((await store.getCampFunnel("tb-camp-01")).lost, 2);
  });
});

describe("alerts workflow", () => {
  test("acknowledge, assign, note, resolve", async () => {
    await store.acknowledgeAlert("tb-alt-01", "Priya Nair");
    await store.assignAlert("tb-alt-01", "Nurse Achieng");
    await store.addAlertNote(
      "tb-alt-01",
      "Called, booked BP review",
      "Priya Nair",
    );
    await store.resolveAlert("tb-alt-01", "Priya Nair");
    const a = (await store.listAlerts()).find((x) => x.id === "tb-alt-01");
    assert.equal(a?.status, "resolved");
    assert.equal(a?.assignedTo, "Nurse Achieng");
    assert.equal(a?.notes.length, 1);
    await assert.rejects(
      store.resolveAlert("tb-alt-01", "x"),
      /already resolved/,
    );
  });
});
