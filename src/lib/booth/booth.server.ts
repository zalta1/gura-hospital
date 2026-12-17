import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { confirmTestVisitPayment, type IssuedTicket } from "@/lib/payments/settle.server";
import { MpesaPaymentProvider, testPaymentsEnabled } from "@/lib/payments/provider";
import { dispatchPendingTicketSms } from "@/lib/sms/ticket-sms";

const DEMO_DEVICE_KEY = "gura-booth-local-demo";
const UNMATCHED = "We could not confirm those details. Check them and try again.";
const LIMITED = "Please wait a moment and try again.";
const REGISTER_INVALID = "Check the name, date of birth, phone number, and identity details.";

export class BoothError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "BoothError";
  }
}

export type BoothLookupResult = {
  matched: boolean;
  limited: boolean;
  maskedName: string | null;
  lookupToken: string | null;
  accountActivated: boolean;
  message: string;
};

export type BoothTicket = IssuedTicket & {
  simulated: boolean;
};

const unmatched = (): BoothLookupResult => ({
  matched: false,
  limited: false,
  maskedName: null,
  lookupToken: null,
  accountActivated: false,
  message: UNMATCHED,
});

export function boothDeviceKey(): string {
  const configured = process.env["GURA_BOOTH_DEVICE_KEY"]?.trim() ?? "";
  if (process.env["NODE_ENV"] === "production") {
    if (!configured || configured === DEMO_DEVICE_KEY) {
      throw new BoothError(503, "Booth is not available.");
    }
    return configured;
  }
  return configured || DEMO_DEVICE_KEY;
}

function serviceClient(): SupabaseClient {
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"] || "";
  if (!url || !key) throw new BoothError(503, "Booth is not available.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function rowOf(data: unknown): Record<string, unknown> | null {
  const row = Array.isArray(data) ? data[0] : data;
  return row && typeof row === "object" ? (row as Record<string, unknown>) : null;
}

function publicError(error: { message?: string } | null): BoothError {
  const message = error?.message ?? "";
  if (message.includes("Please wait a moment")) return new BoothError(429, LIMITED);
  if (message.includes("Check the name")) return new BoothError(400, REGISTER_INVALID);
  if (message.includes("Booth is not available")) return new BoothError(503, "Booth is not available.");
  if (message.includes("That visit is not available")) return new BoothError(400, "That visit is not available.");
  if (message.includes("Confirm who is being treated")) {
    return new BoothError(400, "Confirm who is being treated, then try the payment again.");
  }
  return new BoothError(400, "The booth could not complete that step.");
}

export async function lookupBoothPatient(input: {
  relationship: string;
  phone: string;
  nationalId?: string;
  fullName?: string;
}): Promise<BoothLookupResult> {
  const db = serviceClient();
  const { data, error } = await db.rpc("booth_lookup_patient", {
    p_device_key: boothDeviceKey(),
    p_relationship: input.relationship,
    p_phone: input.phone,
    p_national_id: input.nationalId ?? null,
    p_full_name: input.fullName ?? null,
  });
  if (error) throw publicError(error);
  const row = rowOf(data);
  if (!row) return unmatched();
  if (row["outcome"] === "limited") {
    return {
      matched: false,
      limited: true,
      maskedName: null,
      lookupToken: null,
      accountActivated: false,
      message: LIMITED,
    };
  }
  if (row["outcome"] !== "matched" || typeof row["lookup_token"] !== "string") return unmatched();
  return {
    matched: true,
    limited: false,
    maskedName: typeof row["masked_name"] === "string" ? row["masked_name"] : null,
    lookupToken: row["lookup_token"],
    accountActivated: row["account_activated"] === true,
    message: "",
  };
}

async function beginCheckout(db: SupabaseClient, lookupToken: string, tariffId: string, provider: "test" | "mpesa") {
  const { data, error } = await db.rpc("begin_booth_checkout", {
    p_device_key: boothDeviceKey(),
    p_lookup_token: lookupToken,
    p_tariff_id: tariffId,
    p_provider: provider,
  });
  if (error) throw publicError(error);
  const row = rowOf(data);
  const paymentId = typeof row?.["payment_id"] === "string" ? row["payment_id"] : "";
  const clientSecret = typeof row?.["client_secret"] === "string" ? row["client_secret"] : "";
  if (!paymentId || !clientSecret) throw new BoothError(400, "The booth could not complete that step.");
  return { paymentId, clientSecret };
}

async function registerForToken(input: {
  relationship: string;
  fullName: string;
  dob: string;
  phone: string;
  nationalId?: string;
  guardianNationalId?: string;
}): Promise<string> {
  const db = serviceClient();
  const { data, error } = await db.rpc("booth_register_patient", {
    p_device_key: boothDeviceKey(),
    p_relationship: input.relationship,
    p_full_name: input.fullName,
    p_dob: input.dob,
    p_phone: input.phone,
    p_national_id: input.nationalId?.trim() ? input.nationalId : null,
    p_guardian_national_id: input.guardianNationalId?.trim() ? input.guardianNationalId : null,
  });
  if (error) throw publicError(error);
  const row = rowOf(data);
  if (row?.["outcome"] !== "created" || typeof row["lookup_token"] !== "string") {
    throw new BoothError(400, REGISTER_INVALID);
  }
  return row["lookup_token"];
}

export async function payBoothVisit(input: {
  tariffId: string;
  lookupToken?: string;
  registration?: {
    relationship: string;
    fullName: string;
    dob: string;
    phone: string;
    nationalId?: string;
    guardianNationalId?: string;
  };
}): Promise<BoothTicket> {
  if (!testPaymentsEnabled()) {
    try {
      await new MpesaPaymentProvider().confirm();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Payment could not be confirmed.";
      throw new BoothError(403, message);
    }
    throw new BoothError(403, "Payment could not be confirmed.");
  }

  const lookupToken = input.lookupToken ?? (input.registration ? await registerForToken(input.registration) : "");
  if (!lookupToken) throw new BoothError(400, "Confirm who is being treated, then try the payment again.");
  const started = await beginCheckout(serviceClient(), lookupToken, input.tariffId, "test");
  const ticket = await confirmTestVisitPayment({
    paymentId: started.paymentId,
    clientSecret: started.clientSecret,
  });
  return { ...ticket, simulated: true };
}

export async function callPaidTicket(input: { ticketId: string; actorId: string }): Promise<{
  publicCode: string;
  patientName: string;
  status: string;
  announcement: string;
}> {
  const db = serviceClient();
  const { data, error } = await db.rpc("call_ticket", {
    p_ticket_id: input.ticketId,
    p_actor_id: input.actorId,
  });
  if (error) {
    const message = error.message.includes("cannot be called")
      ? "This ticket cannot be called."
      : "Only a doctor can call a ticket.";
    throw new BoothError(403, message);
  }
  const row = rowOf(data);
  if (!row?.["public_code"]) throw new BoothError(500, "The ticket was not called.");
  try {
    await dispatchPendingTicketSms(db);
  } catch {
    // The call and speaker event are already recorded.
  }
  return {
    publicCode: String(row["public_code"]),
    patientName: String(row["patient_name"] ?? ""),
    status: String(row["status"] ?? "called"),
    announcement: String(row["announcement"] ?? ""),
  };
}
