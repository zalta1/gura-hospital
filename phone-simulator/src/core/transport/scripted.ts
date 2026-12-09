import type { ScenarioEngine } from "../engine";
import type { ClientReply, SimEvent } from "../types";
import type { MessageTransport, PhoneCommand } from "./types";

/** Delivers events produced by the local scripted scenario engine. */
export class ScriptedTransport implements MessageTransport {
  readonly name = "scripted";
  constructor(private readonly engine: ScenarioEngine) {}

  onEvent(handler: (event: SimEvent) => void) {
    return this.engine.onEvent(handler);
  }
  onCommand(_handler: (command: PhoneCommand) => void) {
    return () => {};
  }
  sendReply(reply: ClientReply) {
    this.engine.receiveReply(reply);
  }
  dispose() {}
}
