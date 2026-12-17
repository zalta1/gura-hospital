import { createFileRoute } from "@tanstack/react-router";
import { confirmTestLabPayment } from "@/lib/lab/payments.server";
import { PaymentError } from "@/lib/payments/settle.server";

async function post({ request }: { request: Request }) {
  try {
    const json = (await request.json().catch(() => ({}))) as { paymentId?: unknown; clientSecret?: unknown };
    const payment = await confirmTestLabPayment({
      paymentId: typeof json.paymentId === "string" ? json.paymentId : "",
      clientSecret: typeof json.clientSecret === "string" ? json.clientSecret : "",
    });
    return Response.json({ ok: true, payment, simulated: true });
  } catch (error) {
    const status = error instanceof PaymentError ? error.status : 500;
    const message = error instanceof Error ? error.message : "Payment could not be confirmed.";
    return Response.json({ ok: false, error: message }, { status });
  }
}

export const Route = createFileRoute("/api/payments/lab-confirm")({
  server: { handlers: { POST: post } },
});
