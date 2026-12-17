import { createFileRoute } from "@tanstack/react-router";
import { confirmTestVisitPayment, PaymentError } from "@/lib/payments/settle.server";

async function confirmPost({ request }: { request: Request }) {
  try {
    const json = (await request.json().catch(() => ({}))) as {
      paymentId?: unknown;
      clientSecret?: unknown;
    };
    const ticket = await confirmTestVisitPayment({
      paymentId: typeof json.paymentId === "string" ? json.paymentId : "",
      clientSecret: typeof json.clientSecret === "string" ? json.clientSecret : "",
    });
    return Response.json({ ok: true, ticket, simulated: true });
  } catch (error) {
    const status = error instanceof PaymentError ? error.status : 500;
    const message = error instanceof Error ? error.message : "Payment could not be confirmed.";
    return Response.json({ ok: false, error: message }, { status });
  }
}

export const Route = createFileRoute("/api/payments/confirm")({
  server: {
    handlers: {
      POST: confirmPost,
    },
  },
});
