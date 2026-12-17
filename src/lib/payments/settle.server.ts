import { createClient } from "@supabase/supabase-js";
import { PaymentUnavailableError, paymentProvider, testPaymentsEnabled, mpesaConfigured } from "@/lib/payments/provider";
import { dispatchPendingTicketSms } from "@/lib/sms/ticket-sms";

export type IssuedTicket = {
  ticketId: string;
  publicCode: string;
  amountKsh: number;
  tariffName: string;
  issuedAt: string;
  patientName: string;
  channel: "online" | "walk_in";
  accountActivated: boolean;
  relationship: string;
  dependent: boolean;
  scheduledVisitAt: string | null;
};

export class PaymentError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "PaymentError";
  }
}

function serviceClient() {
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"] || "";
  if (!url || !key) {
    throw new PaymentError(503, "Payment service is not configured.");
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function paymentConfig() {
  const paybill = process.env["MPESA_SHORTCODE"]?.trim() || "247247";
  return {
    testPaymentsEnabled: testPaymentsEnabled(),
    mpesaConfigured: mpesaConfigured(),
    shillingsPerCredit: 50,
    rateLabel: "1 GR = 50 KSh",
    paybillNumber: paybill,
    paybillAccountHint: "Use the visit ticket (RA- or BS-) as the account number.",
  };
}

/**
 * Confirms a pending test payment and asks the database to issue the ticket.
 * The client secret is checked inside the database. The provider reference is
 * created here, never taken from the browser.
 */
export async function confirmTestVisitPayment(input: {
  paymentId: string;
  clientSecret: string;
}): Promise<IssuedTicket> {
  if (!input.paymentId || !input.clientSecret) {
    throw new PaymentError(400, "Payment id and client secret are required.");
  }

  const db = serviceClient();
  const { data: payment, error } = await db
    .from("visit_payments")
    .select("id, provider, status")
    .eq("id", input.paymentId)
    .maybeSingle();
  if (error) throw new PaymentError(500, error.message);
  if (!payment) throw new PaymentError(403, "Payment could not be confirmed.");

  if (payment.provider !== "test") {
    throw new PaymentError(403, "That payment is not a simulated payment.");
  }
  if (payment.status === "succeeded") {
    throw new PaymentError(409, "This payment already has a ticket. Sign in to view it.");
  }
  if (payment.status !== "pending") {
    throw new PaymentError(403, "Payment could not be confirmed.");
  }

  let providerReference: string;
  try {
    const confirmed = await paymentProvider("test").confirm();
    providerReference = confirmed.providerReference;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Payment could not be confirmed.";
    const status = err instanceof PaymentUnavailableError ? 403 : 500;
    throw new PaymentError(status, message);
  }

  const { data, error: settleError } = await db.rpc("settle_visit_payment", {
    p_payment_id: input.paymentId,
    p_client_secret: input.clientSecret,
    p_provider_reference: providerReference,
  });
  if (settleError) throw new PaymentError(403, "Payment could not be confirmed.");
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.public_code || !row.ticket_id) {
    throw new PaymentError(500, "The ticket was not issued.");
  }
  try {
    await dispatchPendingTicketSms(db);
  } catch {
    // The ticket and queue entry are already committed. SMS can be retried.
  }
  const channel = row.channel === "walk_in" ? "walk_in" : "online";
  return {
    ticketId: String(row.ticket_id),
    publicCode: String(row.public_code),
    amountKsh: Number(row.amount_ksh),
    tariffName: String(row.tariff_name ?? "Visit"),
    issuedAt: String(row.issued_at),
    patientName: String(row.patient_name ?? ""),
    channel,
    accountActivated: row.account_activated === true,
    relationship: String(row.relationship ?? "myself"),
    dependent: row.dependent === true,
    scheduledVisitAt: row.scheduled_visit_at ? String(row.scheduled_visit_at) : null,
  };
}
