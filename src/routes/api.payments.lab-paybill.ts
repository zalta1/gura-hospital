import { createFileRoute } from "@tanstack/react-router";
import { confirmLabPaybill } from "@/lib/lab/payments.server";
import { PaymentError } from "@/lib/payments/settle.server";

async function post({ request }: { request: Request }) {
  try {
    const json = (await request.json().catch(() => ({}))) as { orderId?: unknown };
    const payment = await confirmLabPaybill(request, typeof json.orderId === "string" ? json.orderId : "");
    return Response.json({ ok: true, payment, simulated: true });
  } catch (error) {
    const status = error instanceof PaymentError ? error.status : 500;
    const message = error instanceof Error ? error.message : "Paybill payment could not be confirmed.";
    return Response.json({ ok: false, error: message }, { status });
  }
}

export const Route = createFileRoute("/api/payments/lab-paybill")({
  server: { handlers: { POST: post } },
});
