import { createFileRoute } from "@tanstack/react-router";
import { authorizeSignedInRequest } from "@/lib/api-auth";
import { BoothError, callPaidTicket } from "@/lib/booth/booth.server";

async function post({ request }: { request: Request }) {
  const auth = await authorizeSignedInRequest(request);
  if (!auth.authorized || auth.role !== "doctor" || !auth.actorId) {
    return Response.json({ ok: false, error: "Only a doctor can call a ticket." }, { status: 403 });
  }
  try {
    const body = (await request.json().catch(() => ({}))) as { ticketId?: unknown };
    const ticketId = typeof body.ticketId === "string" ? body.ticketId : "";
    if (!/^[0-9a-f-]{36}$/i.test(ticketId)) {
      return Response.json({ ok: false, error: "This ticket cannot be called." }, { status: 400 });
    }
    const called = await callPaidTicket({ ticketId, actorId: auth.actorId });
    return Response.json({ ok: true, ...called });
  } catch (error) {
    const status = error instanceof BoothError ? error.status : 400;
    const message = error instanceof Error ? error.message : "This ticket cannot be called.";
    return Response.json({ ok: false, error: message }, { status });
  }
}

export const Route = createFileRoute("/api/queue/call")({
  server: { handlers: { POST: post } },
});
