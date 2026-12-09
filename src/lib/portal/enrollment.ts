import { supabase } from "@/integrations/supabase/client";

export type EnrollmentIssueResult = {
  delivery: "sms" | "simulator";
  destination: string;
  expiresAt: string;
  code?: string;
  status?: string;
};

export async function issuePatientEnrollmentCode(input: {
  patientId: string;
  phone: string;
  nationalId: string;
}): Promise<EnrollmentIssueResult> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);
  if (!sessionData.session) throw new Error("Sign in as hospital staff before issuing a code.");

  const response = await fetch("/api/enrollment/send-code", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${sessionData.session.access_token}`,
    },
    body: JSON.stringify(input),
  });
  const result = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    delivery?: "sms" | "simulator";
    destination?: string;
    expiresAt?: string;
    code?: string;
    status?: string;
  };
  if (!response.ok || !result.ok || !result.delivery || !result.destination || !result.expiresAt) {
    throw new Error(result.error || "Could not issue a patient enrollment code.");
  }
  return {
    delivery: result.delivery,
    destination: result.destination,
    expiresAt: result.expiresAt,
    ...(result.code ? { code: result.code } : {}),
    ...(result.status ? { status: result.status } : {}),
  };
}

type ClaimRpcClient = {
  rpc(
    name: "claim_patient_enrollment_code",
    args: { p_code: string; p_phone: string; p_national_id: string },
  ): Promise<{ data: unknown; error: { message: string } | null }>;
};

// The identity-aware RPC is introduced by the enrollment migration; keep this
// narrow adapter until generated Supabase types are refreshed.
const enrollmentDb = supabase as unknown as ClaimRpcClient;

export async function claimPatientEnrollmentCode(input: {
  code: string;
  phone: string;
  nationalId: string;
}) {
  const { data, error } = await enrollmentDb.rpc("claim_patient_enrollment_code", {
    p_code: input.code.trim(),
    p_phone: input.phone.trim(),
    p_national_id: input.nationalId.trim(),
  });
  if (error) throw new Error(error.message);
  if (typeof data !== "string") throw new Error("The enrollment code could not be linked to a patient record.");
  return data;
}
