import { createFileRoute } from "@tanstack/react-router";
import { settleLabStkCallback } from "@/lib/lab/payments.server";
import { PaymentError } from "@/lib/payments/settle.server";

async function post({ request }: { request: Request }) {
  const expected = process.env["MPESA_CALLBACK_SECRET"]?.trim() ?? "";
  const given = request.headers.get("x-gura-callback-secret") ?? "";
  if (!expected || given !== expected) {
    return Response.json({ ok: false, error: "M-Pesa callback is not configured." }, { status: 403 });
  }
  try {
    const json = (await request.json().catch(() => ({}))) as {
      Body?: { stkCallback?: { CheckoutRequestID?: string; ResultCode?: number; CallbackMetadata?: { Item?: Array<{ Name?: string; Value?: string | number }> } } };
    };
    const callback = json.Body?.stkCallback;
    const receipt = callback?.CallbackMetadata?.Item?.find((item) => item.Name === "MpesaReceiptNumber")?.Value;
    await settleLabStkCallback({
      checkoutRequestId: callback?.CheckoutRequestID ?? "",
      resultCode: Number(callback?.ResultCode ?? 1),
      receipt: receipt == null ? "" : String(receipt),
    });
    return Response.json({ ok: true });
  } catch (error) {
    const status = error instanceof PaymentError ? error.status : 403;
    const message = error instanceof Error ? error.message : "Payment could not be confirmed.";
    return Response.json({ ok: false, error: message }, { status });
  }
}

export const Route = createFileRoute("/api/payments/mpesa-lab-callback")({
  server: { handlers: { POST: post } },
});
