import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/integrations/supabase/types";
import { sendTwilioActivationSms, TwilioSmsError } from "@/lib/sms/twilio";

type EnrollmentRpcClient = {
  rpc(
    name: "issue_patient_enrollment_code",
    args: { p_patient_id: string; p_phone: string; p_national_id: string },
  ): Promise<{ data: unknown; error: { message: string } | null }>;
};

async function sendEnrollmentCode({ request }: { request: Request }) {
  const accessToken = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]?.trim();
  if (!accessToken) return Response.json({ ok: false, error: "Sign in as staff to issue a code." }, { status: 401 });

  const url = import.meta.env["VITE_SUPABASE_URL"]?.trim();
  const key = (import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] || import.meta.env["VITE_SUPABASE_ANON_KEY"] || "").trim();
  if (!url || !key) return Response.json({ ok: false, error: "Supabase server configuration is missing." }, { status: 503 });

  const userDb = createClient<Database>(url, key, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });

  try {
    const { data: userData, error: userError } = await userDb.auth.getUser(accessToken);
    if (userError || !userData.user) return Response.json({ ok: false, error: "Your session is invalid or expired." }, { status: 401 });
    const { data: profile, error: profileError } = await userDb
      .from("profiles")
      .select("role")
      .eq("id", userData.user.id)
      .maybeSingle();
    if (profileError || !profile || !["admin", "staff"].includes(profile.role)) {
      return Response.json({ ok: false, error: "Only hospital staff can issue patient enrollment codes." }, { status: 403 });
    }

    const input = (await request.json().catch(() => null)) as {
      patientId?: unknown;
      phone?: unknown;
      nationalId?: unknown;
    } | null;
    if (
      typeof input?.patientId !== "string" ||
      typeof input.phone !== "string" ||
      typeof input.nationalId !== "string"
    ) {
      return Response.json({ ok: false, error: "Patient, phone number, and ID number are required." }, { status: 400 });
    }

    const issueDb = userDb as unknown as EnrollmentRpcClient;
    const { data, error } = await issueDb.rpc("issue_patient_enrollment_code", {
      p_patient_id: input.patientId,
      p_phone: input.phone,
      p_national_id: input.nationalId,
    });
    if (error) return Response.json({ ok: false, error: error.message }, { status: 400 });
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== "object") return Response.json({ ok: false, error: "Code issuance returned no result." }, { status: 500 });
    const issued = row as { enrollment_code?: unknown; expires_at?: unknown; delivery_phone?: unknown };
    if (
      typeof issued.enrollment_code !== "string" ||
      typeof issued.expires_at !== "string" ||
      typeof issued.delivery_phone !== "string"
    ) return Response.json({ ok: false, error: "Code issuance response was incomplete." }, { status: 500 });

    const twilioValues = [
      process.env["TWILIO_ACCOUNT_SID"]?.trim(),
      process.env["TWILIO_AUTH_TOKEN"]?.trim(),
      process.env["TWILIO_FROM_NUMBER"]?.trim(),
    ];
    const hasTwilioConfig = twilioValues.some(Boolean);
    const destination = `${issued.delivery_phone.slice(0, 4)}******${issued.delivery_phone.slice(-3)}`;
    if (hasTwilioConfig && !twilioValues.every(Boolean)) {
      return Response.json({ ok: false, error: "Twilio is only partially configured. Complete the server-side SMS settings before issuing a live code." }, { status: 503 });
    }
    if (hasTwilioConfig) {
      const enrollmentUrl = new URL("/enroll", request.url).toString();
      const body = `Gura Hospital patient portal activation code: ${issued.enrollment_code}. Enter it with your phone number and ID at ${enrollmentUrl}. It expires in 24 hours.`;
      try {
        const sent = await sendTwilioActivationSms(issued.delivery_phone, body);
        return Response.json({ ok: true, delivery: "sms", destination, expiresAt: issued.expires_at, status: sent.status });
      } catch (error) {
        const message = error instanceof TwilioSmsError ? error.message : "The SMS could not be delivered. Replace the code before retrying.";
        return Response.json({ ok: false, error: message }, { status: error instanceof TwilioSmsError ? error.status : 502 });
      }
    }

    return Response.json({
      ok: true,
      delivery: "simulator",
      destination,
      expiresAt: issued.expires_at,
      code: issued.enrollment_code,
    });
  } catch {
    return Response.json({ ok: false, error: "Could not issue or send the patient enrollment code." }, { status: 500 });
  }
}

export const Route = createFileRoute("/api/enrollment/send-code")({
  server: { handlers: { POST: sendEnrollmentCode } },
});
