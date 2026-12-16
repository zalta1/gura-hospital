import type { ScenarioEngine } from "../engine";
import type { ClientReply, SimEvent } from "../types";
import { ApiTransport } from "./api";
import { BridgeTransport } from "./bridge";
import { InboxTransport } from "./inbox";
import { ScriptedTransport } from "./scripted";
import type { MessageTransport, PhoneCommand } from "./types";

export type { MessageTransport, PhoneCommand } from "./types";

/** Fans events in from several transports and replies out to all of them. */
class CompositeTransport implements MessageTransport {
  readonly name: string;
  constructor(private readonly parts: MessageTransport[]) {
    this.name = parts.map((part) => part.name).join("+");
  }
  onEvent(handler: (event: SimEvent) => void) {
    const offs = this.parts.map((part) => part.onEvent(handler));
    return () => offs.forEach((off) => off());
  }
  onCommand(handler: (command: PhoneCommand) => void) {
    const offs = this.parts.map((part) => part.onCommand(handler));
    return () => offs.forEach((off) => off());
  }
  sendReply(reply: ClientReply) {
    this.parts.forEach((part) => part.sendReply(reply));
  }
  dispose() {
    this.parts.forEach((part) => part.dispose());
  }
}

/**
 * Pick the transport from VITE_SIM_TRANSPORT:
 *   "scripted" (default) - local demo scenarios + admin bridge
 *   "api"                - real communications API (see api.ts) + admin bridge
 */
export function createTransport(options: {
  engine: ScenarioEngine;
  embedded: boolean;
  getToken: () => Promise<string | null>;
}): MessageTransport {
  const mode = (import.meta.env["VITE_SIM_TRANSPORT"] as string | undefined) ?? "scripted";
  const bridge = new BridgeTransport(options.embedded, (text) => options.engine.log("system", "bridge", text));
  const hospital = ((import.meta.env["VITE_MAIN_APP_URL"] as string | undefined) ?? "http://127.0.0.1:3001").replace(/\/+$/, "");
  const inbox = new InboxTransport(hospital);
  if (mode === "api") {
    const base = (import.meta.env["VITE_SIM_API_URL"] as string | undefined) ?? "";
    return new CompositeTransport([new ApiTransport(base, options.getToken), bridge, inbox]);
  }
  return new CompositeTransport([new ScriptedTransport(options.engine), bridge, inbox]);
}
