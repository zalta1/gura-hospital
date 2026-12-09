import type { AppId, ClientReply, PatientProfile, SimEvent } from "../types";

/** UI-level instructions from the hospital side (e.g. the admin preview). */
export type PhoneCommand =
  | { type: "open-app"; app: AppId }
  | { type: "set-owner"; owner: Pick<PatientProfile, "fullName" | "phone" | "email"> }
  | { type: "unlock" }
  | { type: "open-url"; url: string };

/**
 * The only seam between the phone UI and whatever produces hospital messages.
 * Swap implementations (scripted, bridge, real API) without touching the UI.
 */
export interface MessageTransport {
  readonly name: string;
  onEvent(handler: (event: SimEvent) => void): () => void;
  onCommand(handler: (command: PhoneCommand) => void): () => void;
  sendReply(reply: ClientReply): void;
  dispose(): void;
}
