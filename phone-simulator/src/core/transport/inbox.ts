import { GURA } from "@/core/identity";
import type { ClientReply, SimEvent } from "../types";
import type { MessageTransport, PhoneCommand } from "./types";

/**
 * Local stand-in for SMS. The hospital app queues sign-in texts when Twilio
 * is not configured. This poller is the only reader; the sign-in page never
 * receives the code.
 */
export class InboxTransport implements MessageTransport {
  readonly name = "inbox";
  private handlers = new Set<(event: SimEvent) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(private readonly baseUrl: string) {
    this.timer = setInterval(() => void this.poll(), 3000);
    void this.poll();
  }

  private async poll() {
    if (this.stopped) return;
    const response = await fetch(`${this.baseUrl}/api/simulator/sms`).catch(() => null);
    if (!response?.ok) return;
    const body = (await response.json().catch(() => ({}))) as {
      messages?: { id?: string; body?: string; at?: string }[];
    };
    for (const message of body.messages ?? []) {
      if (!message.body) continue;
      const event: SimEvent = {
        type: "sms",
        id: message.id || `sms-${Date.now()}`,
        at: message.at ? new Date(message.at).getTime() : Date.now(),
        threadId: GURA.smsThreadId,
        body: message.body,
      };
      for (const handler of this.handlers) handler(event);
    }
  }

  onEvent(handler: (event: SimEvent) => void) {
    this.handlers.add(handler);
    return () => void this.handlers.delete(handler);
  }
  onCommand(_handler: (command: PhoneCommand) => void) {
    return () => {};
  }
  sendReply(_reply: ClientReply) {}
  dispose() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.handlers.clear();
  }
}
