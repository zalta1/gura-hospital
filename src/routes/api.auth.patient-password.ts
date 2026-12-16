import { createFileRoute } from "@tanstack/react-router";
import { clientAddress, PASSWORD_ERROR, signInWithPhoneOrEmail } from "@/lib/auth/patient-sign-in.server";

async function passwordSignIn({ request }: { request: Request }) {
  const json = (await request.json().catch(() => ({}))) as { identifier?: unknown; password?: unknown };
  try {
    const session = await signInWithPhoneOrEmail({
      identifier: typeof json.identifier === "string" ? json.identifier : "",
      password: typeof json.password === "string" ? json.password : "",
      ip: clientAddress(request),
    });
    return Response.json({ ok: true, accessToken: session.accessToken, refreshToken: session.refreshToken });
  } catch (error) {
    const message = error instanceof Error ? error.message : PASSWORD_ERROR;
    const status = message === "Too many attempts. Try again later." ? 429 : 401;
    return Response.json({ ok: false, error: message }, { status });
  }
}

export const Route = createFileRoute("/api/auth/patient-password")({
  server: { handlers: { POST: passwordSignIn } },
});
