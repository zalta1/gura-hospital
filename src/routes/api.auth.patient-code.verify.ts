import { createFileRoute } from "@tanstack/react-router";
import { CODE_ERROR, verifyPatientSignInCode } from "@/lib/auth/patient-sign-in.server";

async function verifyCode({ request }: { request: Request }) {
  const json = (await request.json().catch(() => ({}))) as { phone?: unknown; code?: unknown };
  try {
    const session = await verifyPatientSignInCode({
      phone: typeof json.phone === "string" ? json.phone : "",
      code: typeof json.code === "string" ? json.code : "",
    });
    return Response.json({ ok: true, accessToken: session.accessToken, refreshToken: session.refreshToken });
  } catch (error) {
    const message = error instanceof Error ? error.message : CODE_ERROR;
    return Response.json({ ok: false, error: message === CODE_ERROR ? message : CODE_ERROR }, { status: 401 });
  }
}

export const Route = createFileRoute("/api/auth/patient-code/verify")({
  server: { handlers: { POST: verifyCode } },
});
