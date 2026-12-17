import { createFileRoute } from "@tanstack/react-router";
import { BoothError, payBoothVisit } from "@/lib/booth/booth.server";

async function post({ request }: { request: Request }) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      tariffId?: unknown;
      lookupToken?: unknown;
      registration?: {
        relationship?: unknown;
        fullName?: unknown;
        dob?: unknown;
        phone?: unknown;
        nationalId?: unknown;
        guardianNationalId?: unknown;
      };
    };
    const tariffId = typeof body.tariffId === "string" ? body.tariffId : "";
    const lookupToken = typeof body.lookupToken === "string" ? body.lookupToken : "";
    const registration = body.registration;
    const ticket = await payBoothVisit({
      tariffId,
      ...(lookupToken ? { lookupToken } : {}),
      ...(registration && typeof registration.fullName === "string"
        ? {
            registration: {
              relationship: typeof registration.relationship === "string" ? registration.relationship : "",
              fullName: registration.fullName,
              dob: typeof registration.dob === "string" ? registration.dob : "",
              phone: typeof registration.phone === "string" ? registration.phone : "",
              ...(typeof registration.nationalId === "string" ? { nationalId: registration.nationalId } : {}),
              ...(typeof registration.guardianNationalId === "string"
                ? { guardianNationalId: registration.guardianNationalId }
                : {}),
            },
          }
        : {}),
    });
    return Response.json({
      ok: true,
      simulated: ticket.simulated,
      ticket: {
        publicCode: ticket.publicCode,
        patientName: ticket.patientName,
        tariffName: ticket.tariffName,
        amountKsh: ticket.amountKsh,
        issuedAt: ticket.issuedAt,
        channel: ticket.channel,
        relationship: ticket.relationship,
        dependent: ticket.dependent,
        accountActivated: ticket.accountActivated,
      },
    });
  } catch (error) {
    const status = error instanceof BoothError ? error.status : 400;
    const message = error instanceof Error ? error.message : "The booth could not complete that step.";
    return Response.json({ ok: false, error: message }, { status });
  }
}

export const Route = createFileRoute("/api/booth/pay")({
  server: { handlers: { POST: post } },
});
