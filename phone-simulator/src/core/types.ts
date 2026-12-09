/**
 * Shared contract between the hospital "system" (scripted engine today, real
 * API later) and the simulated phone. Anything that crosses a transport must
 * be described here and be JSON-serialisable.
 */

export type AppId = "phone" | "messages" | "whatsapp" | "gmail" | "chrome";
export type ReplyChannel = "sms" | "whatsapp" | "email" | "call" | "browser";

export type WaContent =
  | { kind: "text"; text: string }
  | { kind: "image"; src: string; caption?: string }
  | { kind: "document"; title: string; pages: number; sizeKb: number; url: string; caption?: string };

export type EmailBody =
  | {
      kind: "branded";
      heading: string;
      intro?: string;
      paragraphs: string[];
      highlight?: { label: string; value: string }[];
      button?: { label: string; url: string };
      footnote?: string;
    }
  /** Raw HTML from a real provider; always sanitised before rendering. */
  | { kind: "html"; html: string };

export interface EmailAttachment {
  name: string;
  sizeKb: number;
  url: string;
}

export interface EmailInput {
  from: { name: string; address: string };
  subject: string;
  category: "primary" | "updates";
  preheader: string;
  body: EmailBody;
  attachments?: EmailAttachment[];
}

export interface CallScript {
  /** Lines spoken by the caller, shown as live captions once answered. */
  lines: string[];
  /** Optional IVR options; pressing a digit is sent back as a reply. */
  options?: { digit: string; label: string }[];
}

type EventBase = { id: string; at: number };

/** Events the hospital system sends to the patient's phone. */
export type SimEvent =
  | (EventBase & { type: "sms"; threadId: string; body: string })
  | (EventBase & { type: "whatsapp"; chatId: string; content: WaContent })
  | (EventBase & { type: "email"; email: EmailInput })
  | (EventBase & { type: "call"; caller: { name: string; number: string }; script: CallScript })
  | (EventBase & { type: "typing"; channel: "sms" | "whatsapp"; threadId: string });

/** Distributive Omit so each union member keeps its own fields. */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type SimEventInput = DistributiveOmit<SimEvent, "id" | "at">;

/** Something the patient did on the phone that the system may react to. */
export interface ClientReply {
  channel: ReplyChannel;
  /** SMS thread, WhatsApp chat, email id, call id, or browser page key. */
  threadId: string;
  text: string;
  at: number;
}

export interface PatientProfile {
  id: string | null;
  fullName: string;
  firstName: string;
  phone: string;
  email: string | null;
  /** Next appointment from the hospital record, if any. */
  nextAppointment: { at: string; reason: string | null; campus: string | null } | null;
  /** true when loaded from Supabase for a signed-in patient. */
  live: boolean;
}
