import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { authorizeSignedInRequest } from "@/lib/api-auth";
import { PaymentError, paymentConfig } from "@/lib/payments/settle.server";
import { MpesaPaymentProvider, PaymentUnavailableError, mpesaConfigured, paymentProvider, testPaymentsEnabled } from "@/lib/payments/provider";
import { dispatchPendingTicketSms } from "@/lib/sms/ticket-sms";

function serviceClient() {
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"] || "";
  if (!url || !key) throw new PaymentError(503, "Payment service is not configured.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export type LabPaymentResult = {
  orderId: string;
  status: string;
  amountKsh: number;
  ticketCode: string;
};

/**
 * Confirms a simulated laboratory checkout. The database marks the order paid
 * and does not issue a visit ticket. M-Pesa rows are refused here.
 */
export async function confirmTestLabPayment(input: {
  paymentId: string;
  clientSecret: string;
}): Promise<LabPaymentResult> {
  if (!input.paymentId || !input.clientSecret) {
    throw new PaymentError(400, "Payment id and client secret are required.");
  }
  const db = serviceClient();
  const { data: payment, error } = await db
    .from("lab_payments")
    .select("id, provider, status, order_id")
    .eq("id", input.paymentId)
    .maybeSingle();
  if (error) throw new PaymentError(500, error.message);
  if (!payment) throw new PaymentError(403, "Payment could not be confirmed.");
  if (payment.provider !== "test") {
    throw new PaymentError(403, "That payment is not a simulated payment.");
  }
  if (payment.status === "succeeded") {
    throw new PaymentError(409, "This laboratory order is already paid.");
  }
  if (payment.status !== "pending") {
    throw new PaymentError(403, "Payment could not be confirmed.");
  }

  let providerReference: string;
  try {
    providerReference = (await paymentProvider("test").confirm()).providerReference;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Payment could not be confirmed.";
    const status = err instanceof PaymentUnavailableError ? 403 : 500;
    throw new PaymentError(status, message);
  }

  const { data, error: settleError } = await db.rpc("settle_lab_payment", {
    p_payment_id: input.paymentId,
    p_client_secret: input.clientSecret,
    p_provider_reference: providerReference,
  });
  if (settleError) throw new PaymentError(403, "Payment could not be confirmed.");
  const row = (data ?? {}) as { orderId?: string; status?: string; amountKsh?: number; ticketCode?: string };
  if (!row.orderId) throw new PaymentError(500, "The laboratory order was not updated.");
  return {
    orderId: String(row.orderId),
    status: String(row.status ?? "paid"),
    amountKsh: Number(row.amountKsh ?? 0),
    ticketCode: String(row.ticketCode ?? ""),
  };
}

/**
 * Test-mode Paybill confirmation, or a Daraja callback once credentials exist.
 * The browser never supplies the receipt. Cash is not a path here.
 */
export async function confirmLabPaybill(request: Request, orderId: string): Promise<LabPaymentResult> {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) {
    throw new PaymentError(400, "That laboratory order was not found.");
  }
  const auth = await authorizeSignedInRequest(request);
  if (!auth.authorized || !auth.actorId || !auth.role || auth.role === "system") {
    throw new PaymentError(403, "Sign in to confirm a Paybill payment.");
  }
  if (auth.role !== "patient" && auth.role !== "staff" && auth.role !== "admin" && auth.role !== "doctor") {
    throw new PaymentError(403, "Sign in to confirm a Paybill payment.");
  }
  if (!testPaymentsEnabled()) {
    throw new PaymentError(403, "Paybill confirmation waits for the M-Pesa callback. Test mode is off.");
  }

  const db = serviceClient();
  const { data: order, error } = await db
    .from("lab_orders")
    .select("id, ticket_id, status")
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw new PaymentError(500, error.message);
  if (!order) throw new PaymentError(403, "Paybill payment could not be confirmed.");
  const { data: ticket, error: ticketError } = await db
    .from("visit_tickets")
    .select("public_code")
    .eq("id", order.ticket_id)
    .maybeSingle();
  if (ticketError || !ticket?.public_code) throw new PaymentError(403, "Paybill payment could not be confirmed.");

  const { data, error: settleError } = await db.rpc("settle_lab_paybill", {
    p_order_id: orderId,
    p_actor: auth.actorId,
    p_provider_reference: `PAYBILL-TEST-${randomUUID()}`,
    p_account_reference: String(ticket.public_code),
  });
  if (settleError) throw new PaymentError(403, "Paybill payment could not be confirmed.");
  const row = (data ?? {}) as { orderId?: string; status?: string; amountKsh?: number; ticketCode?: string };
  return {
    orderId: String(row.orderId ?? orderId),
    status: String(row.status ?? "paid"),
    amountKsh: Number(row.amountKsh ?? 0),
    ticketCode: String(row.ticketCode ?? ticket.public_code),
  };
}

/**
 * Starts a real STK push when Daraja credentials exist. The order stays unpaid
 * until settle_lab_stk_callback runs. Test mode does not call Safaricom.
 */
export async function startLabStkPush(paymentId: string): Promise<{ started: boolean; simulated: boolean }> {
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) {
    throw new PaymentError(400, "Payment could not be started.");
  }
  if (testPaymentsEnabled()) {
    return { started: false, simulated: true };
  }
  if (!mpesaConfigured()) {
    throw new PaymentUnavailableError("M-Pesa is not configured. No live credentials are available.");
  }
  const db = serviceClient();
  const prepared = await db.rpc("prepare_lab_mpesa", { p_payment_id: paymentId });
  if (prepared.error) throw new PaymentError(403, "Payment could not be started.");
  const row = (prepared.data ?? {}) as { amountKsh?: number; accountReference?: string };
  const { data: payment } = await db
    .from("lab_payments")
    .select("order_id")
    .eq("id", paymentId)
    .maybeSingle();
  const orderId = payment?.order_id ? String(payment.order_id) : "";
  const { data: order } = await db.from("lab_orders").select("patient_id").eq("id", orderId).maybeSingle();
  const { data: patient } = await db.from("patients").select("phone").eq("id", order?.patient_id ?? "").maybeSingle();
  const phone = String(patient?.phone ?? "");
  const started = await new MpesaPaymentProvider().initiateStkPush({
    phone,
    amountKsh: Number(row.amountKsh ?? 0),
    accountReference: String(row.accountReference ?? "LAB"),
    transactionDesc: "Gura lab",
  });
  const noted = await db.rpc("note_lab_stk", {
    p_payment_id: paymentId,
    p_checkout_request_id: started.checkoutRequestId,
  });
  if (noted.error) throw new PaymentError(502, "M-Pesa started, but the checkout could not be stored.");
  return { started: true, simulated: false };
}

export async function settleLabStkCallback(input: {
  checkoutRequestId: string;
  resultCode: number;
  receipt: string;
}): Promise<void> {
  const secret = process.env["MPESA_CALLBACK_SECRET"]?.trim() ?? "";
  if (!secret || !mpesaConfigured()) {
    throw new PaymentError(403, "M-Pesa callback is not configured.");
  }
  const db = serviceClient();
  const { error } = await db.rpc("settle_lab_stk_callback", {
    p_checkout_request_id: input.checkoutRequestId,
    p_result_code: input.resultCode,
    p_receipt: input.receipt,
  });
  if (error) throw new PaymentError(403, "Payment could not be confirmed.");
}

export async function dispatchLabSms(db?: SupabaseClient): Promise<void> {
  const client = db ?? serviceClient();
  try {
    await dispatchPendingTicketSms(client);
  } catch {
    // The order is already released. The SMS job remains queued.
  }
}

export function labPaybillConfig() {
  return paymentConfig();
}
