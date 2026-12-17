import { createFileRoute } from "@tanstack/react-router";
import { startLabStkPush } from "@/lib/lab/payments.server";
import { PaymentUnavailableError } from "@/lib/payments/provider";
import { PaymentError } from "@/lib/payments/settle.server";

async function post({ request }: { request: Request }) {
  try {
    const json = (await request.json().catch(() => ({}))) as { paymentId?: unknown };
    const started = await startLabStkPush(typeof json.paymentId === "string" ? json.paymentId : "");
    return Response.json({ ok: true, ...started });
  } catch (error) {
    const status = error instanceof PaymentError ? error.status : error instanceof PaymentUnavailableError ? 403 : 500;
    const message = error instanceof Error ? error.message : "Payment could not be started.";
    return Response.json({ ok: false, error: message }, { status });
  }
}

export const Route = createFileRoute("/api/payments/lab-stk")({
  server: { handlers: { POST: post } },
});
