import { createClient } from "@supabase/supabase-js";

/**
 * Server-only helpers for the admin "Registered patients" page.
 *
 * Removing a registered patient deletes their sign-in account (auth user + profile). The database
 * already handles the rest: `patients.profile_id` is `on delete set null`, so the patient record,
 * appointments and clinical history stay in place and the patient simply becomes unregistered
 * again (staff can re-issue an enrollment code). No schema or policy changes are needed.
 */

export class AdminPatientsError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function serviceClient() {
  const url =
    process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"] || "";
  if (!url || !key) {
    throw new AdminPatientsError(
      503,
      "Server is missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY. Add them to .env and restart the dev server.",
    );
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function requireAdmin(request: Request) {
  const token = /^Bearer\s+(.+)$/i
    .exec(request.headers.get("authorization") ?? "")?.[1]
    ?.trim();
  if (!token) throw new AdminPatientsError(401, "Sign in as an administrator.");
  const db = serviceClient();
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user)
    throw new AdminPatientsError(401, "Your session is invalid or expired.");
  const { data: profile } = await db
    .from("profiles")
    .select("role")
    .eq("id", data.user.id)
    .maybeSingle();
  if (profile?.role !== "admin") {
    throw new AdminPatientsError(
      403,
      "Only administrators can remove patient profiles.",
    );
  }
  return { db, actorId: data.user.id };
}

export async function removeRegisteredPatient(
  request: Request,
  patientId: string,
) {
  const { db, actorId } = await requireAdmin(request);

  const { data: patient, error } = await db
    .from("patients")
    .select("id, full_name, profile_id")
    .eq("id", patientId)
    .maybeSingle();
  if (error) throw new AdminPatientsError(500, error.message);
  if (!patient)
    throw new AdminPatientsError(404, "That patient no longer exists.");
  const profileId = patient.profile_id as string | null;
  if (!profileId)
    throw new AdminPatientsError(
      409,
      `${patient.full_name} is not registered.`,
    );

  // Only ever delete patient accounts from this route.
  const { data: profile } = await db
    .from("profiles")
    .select("role")
    .eq("id", profileId)
    .maybeSingle();
  if (profile && profile.role !== "patient") {
    throw new AdminPatientsError(
      409,
      "This record is linked to a non-patient account and cannot be removed here.",
    );
  }

  const { error: deleteError } = await db.auth.admin.deleteUser(profileId);
  if (deleteError) throw new AdminPatientsError(500, deleteError.message);

  await db.from("audit_log").insert({
    actor_id: actorId,
    action: "patient.account.remove",
    target_table: "patients",
    target_id: patientId,
    detail: `Removed registered profile for ${String(patient.full_name)}`,
  });
}

export function adminPatientsErrorResponse(error: unknown) {
  const status = error instanceof AdminPatientsError ? error.status : 500;
  const message = error instanceof Error ? error.message : "Request failed.";
  return Response.json({ ok: false, error: message }, { status });
}
