import type { Scenario, Step } from "@/core/engine";
import { GURA } from "@/core/identity";
import { formatKes } from "@/core/util";
import { buildEnrollmentEvents } from "./enrollment";
import { awaitReply, call, email, hospitalSender, is, noReplySender, note, sms, startsWith, wa, wait } from "./helpers";
import { formatAppointment, labTotal, medTotal, urls, type ScenarioCtx } from "./visit";

const mapImage = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
  <rect width="480" height="300" fill="#eef4f1"/>
  <rect x="20" y="20" width="200" height="120" rx="8" fill="#ffffff" stroke="#0f3d32" stroke-width="2"/>
  <text x="120" y="85" font-family="Arial" font-size="18" text-anchor="middle" fill="#0f3d32">Main block</text>
  <rect x="260" y="20" width="200" height="120" rx="8" fill="#ffffff" stroke="#0f3d32" stroke-width="2"/>
  <text x="360" y="75" font-family="Arial" font-size="18" text-anchor="middle" fill="#0f3d32">Block B</text>
  <text x="360" y="100" font-family="Arial" font-size="15" text-anchor="middle" fill="#b8892b">Laboratory</text>
  <rect x="20" y="170" width="440" height="110" rx="8" fill="#ffffff" stroke="#0f3d32" stroke-width="2"/>
  <text x="240" y="230" font-family="Arial" font-size="18" text-anchor="middle" fill="#0f3d32">Pharmacy · Counter 2</text>
  <path d="M120 140 C 120 160, 360 155, 360 140" stroke="#b8892b" stroke-width="5" fill="none" stroke-dasharray="10 8"/>
  <circle cx="120" cy="140" r="9" fill="#0f3d32"/><circle cx="360" cy="140" r="9" fill="#b8892b"/>
  <text x="128" y="162" font-family="Arial" font-size="13" fill="#0f3d32">You are here</text>
</svg>`)}`;

/* ---------- reusable step blocks (composed into the full journey) ---------- */

const bookingSteps = ({ patient, visit }: ScenarioCtx): Step[] => [
  note("Patient paid the consultation fee online and chose a time"),
  email({
    from: noReplySender,
    subject: `Booking confirmed · Ticket ${visit.ticket}`,
    category: "updates",
    preheader: `${formatAppointment(visit.appointmentAt)} with ${visit.doctor}`,
    body: {
      kind: "branded",
      heading: "Your visit is booked",
      intro: `Hello ${patient.firstName},`,
      paragraphs: [
        "Your consultation fee has been received and your ticket is ready. There is no need to queue at reception: come on time and listen for your ticket number.",
      ],
      highlight: [
        { label: "Ticket", value: visit.ticket },
        { label: "When", value: formatAppointment(visit.appointmentAt) },
        { label: "Doctor", value: `${visit.doctor} · ${visit.specialty}` },
        { label: "Paid", value: `${formatKes(visit.consultationFee)} consultation (M-Pesa)` },
      ],
      button: { label: "View my ticket", url: urls.ticket(visit) },
      footnote: "Gura Hospital does not accept cash. All payments are made in the portal, to the hospital account, or by M-Pesa prompt.",
    },
    attachments: [{ name: `Ticket-${visit.ticket}.pdf`, sizeKb: 84, url: urls.doc(`ticket-${visit.ticket}`) }],
  }),
  wait(1500),
  sms(`Gura Hospital: Your ticket number is ${visit.ticket} for ${formatAppointment(visit.appointmentAt)} with ${visit.doctor}. Details: ${urls.ticket(visit)}`),
  wait(1500),
  wa(`Hello ${patient.firstName} 👋 Your Gura Hospital visit is confirmed. Here is your ticket for ${formatAppointment(visit.appointmentAt)}.`),
  wa({ kind: "document", title: `Ticket-${visit.ticket}.pdf`, pages: 1, sizeKb: 84, url: urls.doc(`ticket-${visit.ticket}`), caption: "Show this at the booth if asked." }, 800),
  wait(3000, "⏩ Simulating: 1 hour before the appointment"),
  sms(`Gura Hospital reminder: your appointment (${visit.ticket}) is in 1 hour at ${visit.campus}. Reply 1 to confirm or 2 to reschedule.`),
  awaitReply({
    channel: "sms",
    threadId: GURA.smsThreadId,
    hint: "Reply 1 to confirm, 2 to reschedule (SMS)",
    quickReplies: ["1", "2"],
    timeoutMs: 90_000,
    branches: [
      { match: is("1", "yes", "confirm"), steps: [sms(`Thank you, ${patient.firstName}. Your visit is confirmed. Please arrive 10 minutes early.`)] },
      {
        match: is("2", "reschedule"),
        steps: [
          sms(`No problem. Choose a new time here: ${urls.reschedule(visit)}`),
          awaitReply({
            channel: "browser",
            threadId: "reschedule",
            hint: "Pick a new slot on the reschedule page (Chrome)",
            timeoutMs: 120_000,
            branches: [
              {
                match: startsWith("reschedule:"),
                steps: [sms(`Gura Hospital: Your visit ${visit.ticket} has been moved. You will get a reminder 1 hour before. See ${urls.ticket(visit)}`)],
              },
            ],
            otherwise: [note("Patient did not pick a slot; booking kept")],
          }),
        ],
      },
    ],
    otherwise: [note("No reply to the reminder; booking kept as is")],
  }),
];

const queueSteps = ({ patient, visit }: ScenarioCtx): Step[] => [
  note("Patient is at the hospital, waiting to be called"),
  sms(`Gura Hospital: ${visit.ticket} will be called in about 5 minutes. Please go to ${visit.room}. Listen for the speakers.`),
  wait(3500),
  call({
    lines: [
      `Hello ${patient.firstName}, this is Gura Hospital.`,
      `Ticket ${visit.ticket.split("-").pop()} is next for ${visit.doctor} in ${visit.room}.`,
      "Press 1 if you are in the building. Press 2 if you need a few more minutes.",
    ],
    options: [
      { digit: "1", label: "I'm in the building" },
      { digit: "2", label: "I need more time" },
    ],
  }),
  awaitReply({
    channel: "call",
    hint: "Answer the call and press 1 or 2 on the keypad",
    quickReplies: ["1", "2", "declined"],
    timeoutMs: 60_000,
    branches: [
      { match: is("1"), steps: [sms(`Thank you. ${visit.doctor} will see you now in ${visit.room}.`)] },
      { match: is("2"), steps: [sms(`Noted. We will call ${visit.ticket} again in 10 minutes. If you are not present when called, your payment becomes credit after 24 hours.`)] },
    ],
    otherwise: [sms(`Gura Hospital: We tried to reach you. ${visit.ticket} is being called now in ${visit.room}.`)],
  }),
];

const labSteps = ({ patient, visit }: ScenarioCtx): Step[] => {
  const testLines = visit.labTests.map((test) => `• ${test.name}: ${formatKes(test.price)}`).join("\n");
  return [
    note(`${visit.doctor} ordered lab tests on ticket ${visit.ticket}`),
    wa(`${visit.doctor} has ordered these tests on your ticket ${visit.ticket}:\n${testLines}\nTotal: ${formatKes(labTotal(visit))}\n\nPay here (no need to go back to reception): ${urls.pay(visit.labRef)}`),
    awaitReply({
      channel: "browser",
      threadId: "pay",
      hint: "Open the payment link and approve the M-Pesa prompt",
      timeoutMs: 120_000,
      branches: [
        {
          match: startsWith(`paid:${visit.labRef}`),
          steps: [
            wa(`✅ Payment of ${formatKes(labTotal(visit))} received for ${visit.labRef}. Please go to the laboratory in Block B; you will be called by ticket number.`),
            wa({ kind: "image", src: mapImage, caption: "Directions: Main block ➜ Block B laboratory" }, 600),
          ],
        },
      ],
      otherwise: [wa(`Reminder: your lab tests (${formatKes(labTotal(visit))}) are waiting for payment: ${urls.pay(visit.labRef)}`)],
    }),
    wait(3000, "⏩ Simulating: sample taken"),
    wa("🧪 Sample taken. Results in about 30 minutes. You may wait in the lounge or go home; we will message you."),
    wait(4000, "⏩ Simulating: doctor reviewed the results"),
    wa(`Your results have been reviewed by ${visit.doctor}, with a plain-language note for you: ${urls.results(visit)}`),
    email({
      from: hospitalSender,
      subject: `Your lab results are ready · ${visit.ticket}`,
      category: "primary",
      preheader: "Reviewed by your doctor, with a plain-language explanation.",
      body: {
        kind: "branded",
        heading: "Your lab results are ready",
        intro: `Hello ${patient.firstName},`,
        paragraphs: [
          `${visit.doctor} has reviewed your results. Each test comes with a short explanation in plain language.`,
          "If you are still at the hospital, your ticket will be called once the doctor is ready to see you again.",
        ],
        highlight: visit.labTests.map((test) => ({ label: test.name, value: test.flag === "normal" ? "Normal" : "Needs attention" })),
        button: { label: "Read my results", url: urls.results(visit) },
      },
      attachments: [{ name: `Lab-results-${visit.ticket}.pdf`, sizeKb: 212, url: urls.doc(`results-${visit.ticket}`) }],
    }),
  ];
};

const pharmacySteps = ({ patient, visit }: ScenarioCtx): Step[] => {
  const medLines = visit.meds.map((med) => `• ${med.name} × ${med.qty}: ${formatKes(med.price)}`).join("\n");
  return [
    note("Pharmacist selected in-stock medicines and agreed the budget with the patient"),
    wa(`💊 Your medication plan from ${visit.doctor}, as agreed with the pharmacist:\n${medLines}\nTotal: ${formatKes(medTotal(visit))}\n\nPay to collect: ${urls.pay(visit.medRef)}`),
    awaitReply({
      channel: "browser",
      threadId: "pay",
      hint: "Pay for medicine on the payment page",
      timeoutMs: 120_000,
      branches: [
        {
          match: startsWith(`paid:${visit.medRef}`),
          steps: [
            wa("✅ Payment received. Your medicine is ready at Pharmacy counter 2. Show your ticket number."),
            email({
              from: noReplySender,
              subject: `Receipt ${visit.medRef} · ${formatKes(medTotal(visit))}`,
              category: "updates",
              preheader: "Thank you for your payment.",
              body: {
                kind: "branded",
                heading: "Payment receipt",
                intro: `Hello ${patient.firstName},`,
                paragraphs: ["Thank you. Here is your receipt and your medication plan. You can also see both in the patient portal."],
                highlight: [
                  ...visit.meds.map((med) => ({ label: `${med.name} × ${med.qty}`, value: formatKes(med.price) })),
                  { label: "Total paid (M-Pesa)", value: formatKes(medTotal(visit)) },
                ],
                button: { label: "Open medication plan", url: urls.plan(visit) },
              },
              attachments: [
                { name: `Receipt-${visit.medRef}.pdf`, sizeKb: 46, url: urls.doc(`receipt-${visit.medRef}`) },
                { name: "Medication-plan.pdf", sizeKb: 98, url: urls.doc(`plan-${visit.ticket}`) },
              ],
            }),
          ],
        },
      ],
      otherwise: [wa(`Reminder: your medicine is ready once paid: ${urls.pay(visit.medRef)}`)],
    }),
  ];
};

const closeSteps = ({ patient, visit }: ScenarioCtx): Step[] => [
  wait(2500, "⏩ Simulating: end of visit"),
  wa({ kind: "document", title: `Visit-summary-${visit.ticket}.pdf`, pages: 2, sizeKb: 156, url: urls.doc(`summary-${visit.ticket}`), caption: "Your visit summary" }),
  sms(`Gura Hospital: Thank you for visiting, ${patient.firstName}. How was your visit today? Rate us: ${urls.rate(visit)}`),
  awaitReply({
    channel: "browser",
    threadId: "rate",
    hint: "Rate the visit on the rating page",
    timeoutMs: 90_000,
    branches: [{ match: startsWith("rated:"), steps: [wa("🙏 Thank you for your feedback. Get well soon!")] }],
  }),
];

/* ---------------------------------- list ---------------------------------- */

export const scenarios: Scenario<ScenarioCtx>[] = [
  {
    id: "enrollment",
    title: "Portal enrollment",
    description: "Activation code by SMS, then a welcome email with the portal link.",
    scope: "agreed",
    build: ({ patient }) => {
      const payload = {
        patientName: patient.fullName,
        phone: patient.phone,
        email: patient.email,
        // Same shape as real codes from issue_patient_enrollment_code (20 hex chars).
        code: Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase(),
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        portalUrl: `${(import.meta.env["VITE_MAIN_APP_URL"] as string | undefined) ?? "http://localhost:3001"}/enroll`,
      };
      return [
        note("Receptionist issued a one-time activation code (demo code, not a real one)"),
        ...buildEnrollmentEvents("sms", payload).map((event): Step => ({ kind: "send", event, typingMs: 800 })),
        wait(2000),
        ...buildEnrollmentEvents("email", payload).map((event): Step => ({ kind: "send", event })),
      ];
    },
  },
  {
    id: "booking",
    title: "Online booking + reminder",
    description: "Payment confirmation, ticket by SMS/WhatsApp, 1-hour reminder (reply 1 / 2).",
    scope: "mixed",
    build: bookingSteps,
  },
  {
    id: "queue",
    title: "Queue: about to be called",
    description: "Heads-up SMS, then a call with keypad options.",
    scope: "mixed",
    build: queueSteps,
  },
  {
    id: "lab",
    title: "Lab tests & results",
    description: "Test prices, M-Pesa prompt, sample taken, results with plain-language note.",
    scope: "demo",
    build: labSteps,
  },
  {
    id: "pharmacy",
    title: "Pharmacy & receipt",
    description: "Agreed medication plan, payment, Gmail receipt with attachments.",
    scope: "demo",
    build: pharmacySteps,
  },
  {
    id: "no-show",
    title: "No-show credit",
    description: "Ticket called with no response; payment becomes credit after 24 hours.",
    scope: "demo",
    build: ({ patient, visit }) => [
      sms(`Gura Hospital: ${visit.ticket} has been called in ${visit.room}. Please come now.`),
      wait(4000, "⏩ Simulating: 24 hours later"),
      email({
        from: noReplySender,
        subject: `${formatKes(visit.noShowCredit)} credit added to your account`,
        category: "updates",
        preheader: "Your unused consultation payment is now available credit.",
        body: {
          kind: "branded",
          heading: "Your payment is now credit",
          intro: `Hello ${patient.firstName},`,
          paragraphs: [
            `Ticket ${visit.ticket} was called but we could not find you. As promised, the amount you paid is now available as credit for a future visit.`,
            "This is not a cash refund: it stays on your hospital record and is used automatically on your next bill.",
          ],
          highlight: [{ label: "Available balance", value: formatKes(visit.noShowCredit) }],
          button: { label: "View my balance", url: urls.balance() },
        },
      }),
      wa(`Hello ${patient.firstName}, ${formatKes(visit.noShowCredit)} from ticket ${visit.ticket} is now credit on your account. Book again any time: ${urls.portal()}`),
    ],
  },
  {
    id: "full-journey",
    title: "Full visit journey",
    description: "Booking → queue → lab → pharmacy → summary and rating, on one ticket.",
    scope: "demo",
    build: (ctx) => [...bookingSteps(ctx), ...queueSteps(ctx), ...labSteps(ctx), ...pharmacySteps(ctx), ...closeSteps(ctx)],
  },
];
