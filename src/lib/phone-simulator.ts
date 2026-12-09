/**
 * postMessage protocol for the embedded Gura phone simulator
 * (phone-simulator/, default http://localhost:3002). Keep in sync with
 * phone-simulator/src/core/bridge-protocol.ts.
 */

export type SimulatorChannel = "sms" | "whatsapp" | "call" | "email" | "browser";

export interface SimulatorOwner {
  fullName: string;
  phone: string;
  email: string | null;
}

export interface SimulatorEnrollmentPayload {
  patientName: string;
  phone: string;
  email: string | null;
  code: string;
  expiresAt: string;
  portalUrl: string;
}

export type AdminToSimulator =
  | { source: "gura-admin"; type: "open-channel"; channel: SimulatorChannel; owner?: SimulatorOwner }
  | { source: "gura-admin"; type: "deliver-enrollment"; channel: SimulatorChannel; payload: SimulatorEnrollmentPayload };

export function phoneSimulatorUrl(): string {
  const configured = (import.meta.env["VITE_PHONE_SIMULATOR_URL"] as string | undefined)?.trim();
  return (configured || "http://localhost:3002").replace(/\/+$/, "");
}

export function isSimulatorReady(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const value = data as { source?: unknown; type?: unknown };
  return value.source === "gura-phone-simulator" && value.type === "ready";
}
