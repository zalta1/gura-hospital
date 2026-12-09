/**
 * postMessage protocol between the Gura admin app (parent window) and the
 * embedded simulator (iframe). Keep in sync with
 * src/lib/phone-simulator.ts in the main app.
 */

export type BridgeChannel = "sms" | "whatsapp" | "call" | "email" | "browser";

export interface EnrollmentPayload {
  patientName: string;
  phone: string;
  email: string | null;
  code: string;
  expiresAt: string;
  portalUrl: string;
}

export type AdminToSimulator =
  | { source: "gura-admin"; type: "open-channel"; channel: BridgeChannel; owner?: { fullName: string; phone: string; email: string | null } }
  | { source: "gura-admin"; type: "deliver-enrollment"; channel: BridgeChannel; payload: EnrollmentPayload };

export type SimulatorToAdmin = { source: "gura-phone-simulator"; type: "ready" };

export const BROADCAST_NAME = "gura-phone-simulator";

export function isAdminMessage(data: unknown): data is AdminToSimulator {
  if (!data || typeof data !== "object") return false;
  const value = data as { source?: unknown; type?: unknown };
  return value.source === "gura-admin" && (value.type === "open-channel" || value.type === "deliver-enrollment");
}

export const CHANNEL_TO_APP = {
  sms: "messages",
  whatsapp: "whatsapp",
  call: "phone",
  email: "gmail",
  browser: "chrome",
} as const;

/** Origins allowed to drive the embedded simulator. */
export function allowedAdminOrigins(): string[] {
  const configured = (import.meta.env["VITE_SIM_ADMIN_ORIGINS"] as string | undefined)?.split(",") ?? [];
  const defaults = ["http://localhost:3001", "http://127.0.0.1:3001"];
  return [...new Set([...defaults, ...configured.map((origin) => origin.trim()).filter(Boolean)])];
}
