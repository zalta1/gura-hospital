import type { ClientReply, ReplyChannel, SimEvent, SimEventInput } from "./types";
import { uid } from "./util";

/**
 * Scripted stand-in for the hospital system. Plays scenario steps with
 * timing, and branches on what the patient replies.
 */

export type Step =
  | { kind: "send"; event: SimEventInput; typingMs?: number }
  | { kind: "wait"; ms: number; label?: string }
  | { kind: "note"; text: string }
  | {
      kind: "await";
      channel: ReplyChannel | ReplyChannel[];
      threadId?: string;
      hint: string;
      quickReplies?: string[];
      timeoutMs?: number;
      branches: { match: (text: string) => boolean; steps: Step[] }[];
      otherwise?: Step[];
    };

export interface Scenario<Ctx> {
  id: string;
  title: string;
  description: string;
  /** agreed = within decided SMS scope; mixed = agreed SMS plus demo channels; demo = showcase only */
  scope: "agreed" | "mixed" | "demo";
  build(ctx: Ctx): Step[];
}

export type EngineStatus = "idle" | "running" | "paused" | "waiting" | "done";

export interface EngineSnapshot {
  status: EngineStatus;
  scenarioId: string | null;
  scenarioTitle: string | null;
  sent: number;
  waiting: { hint: string; quickReplies: string[]; channels: ReplyChannel[] } | null;
  speed: number;
}

export interface LogEntry {
  id: string;
  at: number;
  direction: "out" | "in" | "system";
  channel: string;
  text: string;
}

class Cancelled extends Error {}

const TICK = 40;

export class ScenarioEngine {
  private run = 0;
  private paused = false;
  private stepBudget: number | null = null;
  private pending: { channels: ReplyChannel[]; threadId?: string; resolve: (reply: ClientReply | null) => void } | null = null;
  private snapshot: EngineSnapshot = { status: "idle", scenarioId: null, scenarioTitle: null, sent: 0, waiting: null, speed: 1 };
  private eventListeners = new Set<(event: SimEvent) => void>();
  private logListeners = new Set<(entry: LogEntry) => void>();
  private stateListeners = new Set<(snapshot: EngineSnapshot) => void>();

  onEvent(listener: (event: SimEvent) => void) {
    this.eventListeners.add(listener);
    return () => void this.eventListeners.delete(listener);
  }
  onLog(listener: (entry: LogEntry) => void) {
    this.logListeners.add(listener);
    return () => void this.logListeners.delete(listener);
  }
  onState(listener: (snapshot: EngineSnapshot) => void) {
    this.stateListeners.add(listener);
    listener(this.snapshot);
    return () => void this.stateListeners.delete(listener);
  }
  getSnapshot() {
    return this.snapshot;
  }

  private setState(patch: Partial<EngineSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.stateListeners) listener(this.snapshot);
  }

  log(direction: LogEntry["direction"], channel: string, text: string) {
    const entry: LogEntry = { id: uid("log"), at: Date.now(), direction, channel, text };
    for (const listener of this.logListeners) listener(entry);
  }

  /** Emit an event to the phone immediately (manual trigger or scenario step). */
  emit(input: SimEventInput): SimEvent {
    const event = { ...input, id: uid("evt"), at: Date.now() } as SimEvent;
    for (const listener of this.eventListeners) listener(event);
    if (event.type !== "typing") this.log("out", event.type, describeEvent(event));
    return event;
  }

  setSpeed(speed: number) {
    this.setState({ speed });
  }

  async play<Ctx>(scenario: Scenario<Ctx>, ctx: Ctx) {
    this.stop();
    const run = ++this.run;
    this.paused = false;
    this.stepBudget = null;
    this.setState({ status: "running", scenarioId: scenario.id, scenarioTitle: scenario.title, sent: 0, waiting: null });
    this.log("system", "engine", `Started scenario: ${scenario.title}`);
    try {
      await this.runSteps(scenario.build(ctx), run);
      if (run === this.run) {
        this.setState({ status: "done", waiting: null });
        this.log("system", "engine", `Finished scenario: ${scenario.title}`);
      }
    } catch (error) {
      if (!(error instanceof Cancelled)) throw error;
    }
  }

  pause() {
    if (this.snapshot.status === "running" || this.snapshot.status === "waiting") {
      this.paused = true;
      this.setState({ status: "paused" });
    }
  }

  resume() {
    if (this.snapshot.status !== "paused") return;
    this.paused = false;
    this.stepBudget = null;
    this.setState({ status: this.pending ? "waiting" : "running" });
  }

  /** Run until the next message is sent, then pause again. */
  step() {
    if (this.snapshot.status !== "paused") return;
    this.stepBudget = 1;
    this.paused = false;
    this.setState({ status: this.pending ? "waiting" : "running" });
  }

  stop() {
    this.run += 1;
    this.paused = false;
    this.pending?.resolve(null);
    this.pending = null;
    if (this.snapshot.status !== "idle") this.log("system", "engine", "Scenario stopped");
    this.setState({ status: "idle", scenarioId: null, scenarioTitle: null, waiting: null, sent: 0 });
  }

  /** Give up waiting for the patient and take the "no reply" branch. */
  skipWait() {
    this.pending?.resolve(null);
  }

  /** Called by the transport whenever the patient replies on the phone. */
  receiveReply(reply: ClientReply) {
    this.log("in", reply.channel, `${reply.threadId}: ${reply.text}`);
    const pending = this.pending;
    if (!pending) return;
    if (!pending.channels.includes(reply.channel)) return;
    if (pending.threadId && pending.threadId !== reply.threadId) return;
    pending.resolve(reply);
  }

  private async runSteps(steps: Step[], run: number): Promise<void> {
    for (const step of steps) {
      await this.gate(run);
      switch (step.kind) {
        case "note":
          this.log("system", "script", step.text);
          break;
        case "wait":
          if (step.label) this.log("system", "script", step.label);
          await this.sleep(step.ms, run);
          break;
        case "send": {
          const ev = step.event;
          if (step.typingMs && (ev.type === "sms" || ev.type === "whatsapp")) {
            this.emit({
              type: "typing",
              channel: ev.type,
              threadId: ev.type === "sms" ? ev.threadId : ev.chatId,
            });
            await this.sleep(step.typingMs, run);
          }
          this.emit(ev);
          this.setState({ sent: this.snapshot.sent + 1 });
          if (this.stepBudget !== null) {
            this.stepBudget -= 1;
            if (this.stepBudget <= 0) {
              this.stepBudget = null;
              this.paused = true;
              this.setState({ status: "paused" });
            }
          }
          break;
        }
        case "await": {
          const reply = await this.awaitReply(step, run);
          const text = reply?.text.trim() ?? "";
          const branch = reply ? step.branches.find((candidate) => candidate.match(text)) : undefined;
          if (branch) await this.runSteps(branch.steps, run);
          else if (step.otherwise) await this.runSteps(step.otherwise, run);
          break;
        }
      }
    }
  }

  private awaitReply(step: Extract<Step, { kind: "await" }>, run: number): Promise<ClientReply | null> {
    const channels = Array.isArray(step.channel) ? step.channel : [step.channel];
    this.setState({ status: this.paused ? "paused" : "waiting", waiting: { hint: step.hint, quickReplies: step.quickReplies ?? [], channels } });
    this.log("system", "engine", `Waiting for patient: ${step.hint}`);
    return new Promise<ClientReply | null>((resolve, reject) => {
      let settled = false;
      const finish = (reply: ClientReply | null) => {
        if (settled) return;
        settled = true;
        this.pending = null;
        if (run !== this.run) {
          reject(new Cancelled());
          return;
        }
        this.setState({ waiting: null, status: this.paused ? "paused" : "running" });
        if (!reply) this.log("system", "engine", "No matching reply; continuing");
        resolve(reply);
      };
      this.pending = { channels, ...(step.threadId ? { threadId: step.threadId } : {}), resolve: finish };
      if (step.timeoutMs) {
        this.sleep(step.timeoutMs, run).then(() => finish(null), () => finish(null));
      }
    });
  }

  private async gate(run: number) {
    while (this.paused) {
      if (run !== this.run) throw new Cancelled();
      await delay(TICK);
    }
    if (run !== this.run) throw new Cancelled();
  }

  private async sleep(ms: number, run: number) {
    let remaining = ms;
    while (remaining > 0) {
      if (run !== this.run) throw new Cancelled();
      await delay(TICK);
      if (!this.paused) remaining -= TICK * this.snapshot.speed;
    }
    if (run !== this.run) throw new Cancelled();
  }
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function describeEvent(event: SimEvent): string {
  switch (event.type) {
    case "sms":
      return event.body;
    case "whatsapp":
      return event.content.kind === "text"
        ? event.content.text
        : event.content.kind === "image"
          ? `[image] ${event.content.caption ?? ""}`
          : `[document] ${event.content.title}`;
    case "email":
      return `${event.email.subject}`;
    case "call":
      return `Incoming call from ${event.caller.name}`;
    case "typing":
      return "typing…";
  }
}
