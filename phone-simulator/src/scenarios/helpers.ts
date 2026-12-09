import type { Step } from "@/core/engine";
import { GURA } from "@/core/identity";
import type { CallScript, EmailInput, ReplyChannel, WaContent } from "@/core/types";

export const sms = (body: string, typingMs = 1200): Step => ({
  kind: "send",
  event: { type: "sms", threadId: GURA.smsThreadId, body },
  typingMs,
});

export const wa = (content: WaContent | string, typingMs = 1500): Step => ({
  kind: "send",
  event: { type: "whatsapp", chatId: GURA.whatsappChatId, content: typeof content === "string" ? { kind: "text", text: content } : content },
  typingMs,
});

export const email = (input: EmailInput): Step => ({ kind: "send", event: { type: "email", email: input } });

export const call = (script: CallScript): Step => ({
  kind: "send",
  event: { type: "call", caller: { name: GURA.name, number: GURA.phone }, script },
});

export const wait = (ms: number, label?: string): Step => ({ kind: "wait", ms, ...(label ? { label } : {}) });
export const note = (text: string): Step => ({ kind: "note", text });

export const is = (...values: string[]) => (text: string) => values.some((value) => text.trim().toLowerCase() === value.toLowerCase());
export const startsWith = (prefix: string) => (text: string) => text.startsWith(prefix);

export function awaitReply(options: {
  channel: ReplyChannel | ReplyChannel[];
  threadId?: string;
  hint: string;
  quickReplies?: string[];
  timeoutMs?: number;
  branches: { match: (text: string) => boolean; steps: Step[] }[];
  otherwise?: Step[];
}): Step {
  return { kind: "await", ...options };
}

export const hospitalSender = { name: GURA.name, address: GURA.email };
export const noReplySender = { name: GURA.name, address: GURA.noReply };
