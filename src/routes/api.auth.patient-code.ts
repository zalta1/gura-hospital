import { createFileRoute } from "@tanstack/react-router";
import {
  clientAddress,
  deviceId,
  requestPatientSignInCode,
  signInCodeEchoEnabled,
} from "@/lib/auth/patient-sign-in.server";

async function requestCode({ request }: { request: Request }) {
  const json = (await request.json().catch(() => ({}))) as { phone?: unknown };
  const phone = typeof json.phone === "string" ? json.phone : "";
  try {
    const result = await requestPatientSignInCode({
      phone,
      ip: clientAddress(request),
      device: deviceId(request),
    });
    return Response.json({
      ok: true,
      message: result.message,
      ...(signInCodeEchoEnabled() && result.code ? { testCode: result.code } : {}),
    });
  } catch {
    return Response.json(
      { ok: true, message: "If this number is registered with Gura Hospital, we've sent a sign-in code. It expires in 5 minutes." },
    );
  }
}

export const Route = createFileRoute("/api/auth/patient-code")({
  server: { handlers: { POST: requestCode } },
});
