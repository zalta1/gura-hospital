import { createFileRoute } from "@tanstack/react-router";
import { BoothError, lookupBoothPatient } from "@/lib/booth/booth.server";

async function post({ request }: { request: Request }) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      relationship?: unknown;
      phone?: unknown;
      nationalId?: unknown;
      fullName?: unknown;
    };
    const result = await lookupBoothPatient({
      relationship: typeof body.relationship === "string" ? body.relationship : "",
      phone: typeof body.phone === "string" ? body.phone : "",
      ...(typeof body.nationalId === "string" ? { nationalId: body.nationalId } : {}),
      ...(typeof body.fullName === "string" ? { fullName: body.fullName } : {}),
    });
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const status = error instanceof BoothError ? error.status : 400;
    const message = error instanceof Error ? error.message : "The booth could not complete that step.";
    return Response.json({ ok: false, error: message }, { status });
  }
}

export const Route = createFileRoute("/api/booth/lookup")({
  server: { handlers: { POST: post } },
});
