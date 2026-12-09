import { buildEnrollmentEvents } from "@/scenarios/enrollment";
import { allowedAdminOrigins, BROADCAST_NAME, CHANNEL_TO_APP, isAdminMessage } from "../bridge-protocol";
import type { ClientReply, SimEvent, SimEventInput } from "../types";
import { uid } from "../util";
import type { MessageTransport, PhoneCommand } from "./types";

type BroadcastMessage =
  | { kind: "event"; event: SimEvent }
  | { kind: "reply"; reply: ClientReply };

/**
 * Receives events from the Gura admin app.
 *
 * - Embedded mode: the admin page posts messages into this iframe. We turn
 *   them into phone events, then re-broadcast them on a BroadcastChannel.
 * - Standalone mode: listens on the BroadcastChannel, so a full simulator tab
 *   in the same browser receives what the admin page sent.
 */
export class BridgeTransport implements MessageTransport {
  readonly name = "bridge";
  private eventHandlers = new Set<(event: SimEvent) => void>();
  private commandHandlers = new Set<(command: PhoneCommand) => void>();
  private channel: BroadcastChannel | null = null;
  private readonly origins = allowedAdminOrigins();
  private readonly onWindowMessage = (message: MessageEvent) => this.handleAdminMessage(message);

  constructor(
    private readonly embedded: boolean,
    private readonly log: (text: string) => void,
  ) {
    if (typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel(BROADCAST_NAME);
      this.channel.onmessage = (message: MessageEvent<BroadcastMessage>) => {
        if (message.data?.kind === "event" && !this.embedded) {
          this.log(`Received from admin bridge: ${message.data.event.type}`);
          this.dispatchEvent(message.data.event);
        }
      };
    }
    if (embedded) {
      window.addEventListener("message", this.onWindowMessage);
      this.announceReady();
    }
  }

  private announceReady() {
    if (window.parent === window) return;
    let parentOrigin: string | null = null;
    try {
      parentOrigin = document.referrer ? new URL(document.referrer).origin : null;
    } catch {
      parentOrigin = null;
    }
    const targets = parentOrigin && this.origins.includes(parentOrigin) ? [parentOrigin] : this.origins;
    for (const origin of targets) {
      try {
        window.parent.postMessage({ source: "gura-phone-simulator", type: "ready" }, origin);
      } catch {
        /* origin mismatch is expected for non-matching targets */
      }
    }
  }

  private handleAdminMessage(message: MessageEvent) {
    if (!this.origins.includes(message.origin)) return;
    if (!isAdminMessage(message.data)) return;
    const data = message.data;
    if (data.type === "open-channel") {
      if (data.owner) this.dispatchCommand({ type: "set-owner", owner: data.owner });
      this.dispatchCommand({ type: "unlock" });
      this.dispatchCommand({ type: "open-app", app: CHANNEL_TO_APP[data.channel] });
      return;
    }
    const { payload, channel } = data;
    this.log(`Admin issued enrollment code via ${channel}`);
    this.dispatchCommand({ type: "set-owner", owner: { fullName: payload.patientName, phone: payload.phone, email: payload.email } });
    this.dispatchCommand({ type: "unlock" });
    this.dispatchCommand({ type: "open-app", app: CHANNEL_TO_APP[channel] });
    for (const input of buildEnrollmentEvents(channel, payload)) {
      const event = this.stamp(input);
      this.dispatchEvent(event);
      this.channel?.postMessage({ kind: "event", event } satisfies BroadcastMessage);
    }
    if (channel === "browser") this.dispatchCommand({ type: "open-url", url: payload.portalUrl });
  }

  private stamp(input: SimEventInput): SimEvent {
    return { ...input, id: uid("bridge"), at: Date.now() } as SimEvent;
  }

  private dispatchEvent(event: SimEvent) {
    for (const handler of this.eventHandlers) handler(event);
  }
  private dispatchCommand(command: PhoneCommand) {
    for (const handler of this.commandHandlers) handler(command);
  }

  onEvent(handler: (event: SimEvent) => void) {
    this.eventHandlers.add(handler);
    return () => void this.eventHandlers.delete(handler);
  }
  onCommand(handler: (command: PhoneCommand) => void) {
    this.commandHandlers.add(handler);
    return () => void this.commandHandlers.delete(handler);
  }
  sendReply(reply: ClientReply) {
    this.channel?.postMessage({ kind: "reply", reply } satisfies BroadcastMessage);
  }
  dispose() {
    window.removeEventListener("message", this.onWindowMessage);
    this.channel?.close();
    this.eventHandlers.clear();
    this.commandHandlers.clear();
  }
}
