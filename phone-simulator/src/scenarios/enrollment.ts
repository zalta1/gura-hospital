import type { BridgeChannel, EnrollmentPayload } from "@/core/bridge-protocol";
import { GURA } from "@/core/identity";
import type { SimEventInput } from "@/core/types";

function expiry(payload: EnrollmentPayload) {
  const date = new Date(payload.expiresAt);
  return Number.isNaN(date.getTime()) ? "in 24 hours" : date.toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" });
}

/** Read a code aloud in groups of four: "9 D C 7, D F 1 B, …". */
function spell(code: string) {
  return (code.match(/.{1,4}/g) ?? [code]).map((group) => group.split("").join(" ")).join(", ");
}

/** Turn an admin-issued enrollment code into what the patient's phone receives. */
export function buildEnrollmentEvents(channel: BridgeChannel, payload: EnrollmentPayload): SimEventInput[] {
  const first = payload.patientName.split(/\s+/)[0] || "there";
  const text = `Gura Hospital: Hello ${first}, your patient portal activation code is ${payload.code}. Activate at ${payload.portalUrl} with your phone number and ID. Expires ${expiry(payload)}. Never share this code.`;

  switch (channel) {
    case "sms":
    case "browser":
      return [{ type: "sms", threadId: GURA.smsThreadId, body: text }];
    case "whatsapp":
      return [{ type: "whatsapp", chatId: GURA.whatsappChatId, content: { kind: "text", text } }];
    case "call":
      return [
        {
          type: "call",
          caller: { name: GURA.name, number: GURA.phone },
          script: {
            lines: [
              `Hello ${first}, this is Gura Hospital.`,
              `Your patient portal activation code is ${spell(payload.code)}.`,
              `Again, your code is ${spell(payload.code)}.`,
              "It expires in 24 hours. Visit the Gura patient portal and enter it with your phone number and ID.",
              "Press 1 to hear the code again.",
            ],
            options: [{ digit: "1", label: "Repeat the code" }],
          },
        },
      ];
    case "email":
      return [
        {
          type: "email",
          email: {
            from: { name: GURA.name, address: GURA.noReply },
            subject: "Activate your Gura Hospital patient portal",
            category: "primary",
            preheader: `Your one-time activation code is ${payload.code}.`,
            body: {
              kind: "branded",
              heading: "Activate your patient portal",
              intro: `Hello ${first},`,
              paragraphs: [
                "Gura Hospital has registered you for the patient portal. Use the one-time code below with the phone number and ID you gave at reception.",
                "Once activated you can see your ticket, payments, balance and medication plan in one place.",
              ],
              highlight: [
                { label: "Activation code", value: payload.code },
                { label: "Expires", value: expiry(payload) },
              ],
              button: { label: "Activate my account", url: payload.portalUrl },
              footnote: "If you did not visit Gura Hospital, ignore this email. Never share this code with anyone, including hospital staff.",
            },
          },
        },
      ];
  }
}
