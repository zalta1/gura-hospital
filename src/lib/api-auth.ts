/**
 * Authorization for hospital messaging routes (SMS, voice calls, email).
 *
 * A bearer token is accepted only when it is the configured internal secret
 * or a real Supabase session for an admin, doctor, or staff account.
 * A long random string is not a credential. Local development does not skip this check.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export type MessagingAuth =
  | { authorized: true; actorId: string | null; role: "system" | "admin" | "doctor" | "staff" | "patient" }
  | { authorized: false; reason: string };

const HOSPITAL_ROLES = new Set(["admin", "doctor", "staff"]);

function constantTimeCompare(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a).digest();
  const hashB = createHash("sha256").update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

export function bearerToken(authorization: string | null | undefined): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
  const token = match?.[1]?.trim() ?? "";
  return token.length > 0 ? token : null;
}

function internalSecret(): string | null {
  const secret = process.env["INTERNAL_API_SECRET"] || process.env["LOVABLE_CRON_SECRET"] || "";
  return secret.length > 0 ? secret : null;
}

function authClient() {
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const key =
    process.env["SUPABASE_SERVICE_ROLE_KEY"] ||
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    process.env["VITE_SUPABASE_ANON_KEY"] ||
    "";
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function profileForToken(token: string): Promise<{ id: string; role: string } | null> {
  if (token.split(".").length !== 3) return null;
  const db = authClient();
  if (!db) return null;
  try {
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) return null;
    const { data: profile, error: profileError } = await db
      .from("profiles")
      .select("role")
      .eq("id", data.user.id)
      .maybeSingle();
    if (profileError || !profile?.role) return null;
    return { id: data.user.id, role: String(profile.role) };
  } catch {
    return null;
  }
}

export async function authorizeHospitalMessagingAuthorization(
  authorization: string | null | undefined,
): Promise<MessagingAuth> {
  const token = bearerToken(authorization);
  if (!token) {
    return { authorized: false, reason: "Sign in required." };
  }

  const secret = internalSecret();
  if (secret && constantTimeCompare(token, secret)) {
    return { authorized: true, actorId: null, role: "system" };
  }

  const profile = await profileForToken(token);
  if (!profile || !HOSPITAL_ROLES.has(profile.role)) {
    return {
      authorized: false,
      reason: "Only a signed-in hospital staff member can send messages for the hospital.",
    };
  }

  return {
    authorized: true,
    actorId: profile.id,
    role: profile.role as "admin" | "doctor" | "staff",
  };
}

export async function authorizeHospitalMessaging(request: Request): Promise<MessagingAuth> {
  return authorizeHospitalMessagingAuthorization(request.headers.get("authorization"));
}

/** Browser voice session. A real signed-in user, or the internal secret. Not a long random token. */
export async function authorizeSignedInRequest(request: Request): Promise<MessagingAuth> {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return { authorized: false, reason: "Sign in required." };
  const secret = internalSecret();
  if (secret && constantTimeCompare(token, secret)) {
    return { authorized: true, actorId: null, role: "system" };
  }
  const profile = await profileForToken(token);
  if (!profile) return { authorized: false, reason: "Invalid or expired session." };
  if (profile.role === "admin" || profile.role === "doctor" || profile.role === "staff" || profile.role === "patient") {
    return {
      authorized: true,
      actorId: profile.id,
      role: profile.role as "admin" | "doctor" | "staff" | "patient",
    };
  }
  return { authorized: false, reason: "Invalid or expired session." };
}
