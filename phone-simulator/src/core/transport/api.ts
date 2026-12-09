import type { ClientReply, SimEvent } from "../types";
import type { MessageTransport, PhoneCommand } from "./types";

/**
 * Real-API transport (not used yet). When the Gura communications API exists,
 * point VITE_SIM_API_URL at it and set VITE_SIM_TRANSPORT=api.
 *
 * Expected contract (adjust here only; the UI does not change):
 *   GET  {base}/patients/me/events   Server-Sent Events, each `data:` is a SimEvent JSON
 *   POST {base}/patients/me/replies  body: ClientReply
 * Both calls send `Authorization: Bearer <patient access token>`.
 */
export class ApiTransport implements MessageTransport {
  readonly name = "api";
  private handlers = new Set<(event: SimEvent) => void>();
  private abort = new AbortController();

  constructor(
    private readonly baseUrl: string,
    private readonly getToken: () => Promise<string | null>,
  ) {
    void this.listen();
  }

  private async listen() {
    const token = await this.getToken();
    if (!token) return;
    // fetch-based SSE so we can send the Authorization header.
    const response = await fetch(`${this.baseUrl}/patients/me/events`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
      signal: this.abort.signal,
    }).catch(() => null);
    if (!response?.body) return;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
      if (done) break;
      buffer += value ?? "";
      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() ?? "";
      for (const chunk of chunks) {
        const data = chunk
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .join("\n");
        if (!data) continue;
        try {
          const event = JSON.parse(data) as SimEvent;
          for (const handler of this.handlers) handler(event);
        } catch {
          /* ignore malformed frames */
        }
      }
    }
  }

  onEvent(handler: (event: SimEvent) => void) {
    this.handlers.add(handler);
    return () => void this.handlers.delete(handler);
  }
  onCommand(_handler: (command: PhoneCommand) => void) {
    return () => {};
  }
  sendReply(reply: ClientReply) {
    void this.getToken().then((token) =>
      fetch(`${this.baseUrl}/patients/me/replies`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(reply),
      }).catch(() => undefined),
    );
  }
  dispose() {
    this.abort.abort();
    this.handlers.clear();
  }
}
