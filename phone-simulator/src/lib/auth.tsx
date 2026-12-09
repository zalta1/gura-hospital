import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { PatientProfile } from "@/core/types";

/**
 * Patient sign-in against the same local Supabase stack as the main app.
 * Uses the public (publishable/anon) key only, and its own storage key so the
 * simulator's patient session never collides with an admin session.
 */

const url = (import.meta.env["VITE_SUPABASE_URL"] as string | undefined)?.trim();
const key = ((import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined) || (import.meta.env["VITE_SUPABASE_ANON_KEY"] as string | undefined) || "").trim();

export const supabase: SupabaseClient | null =
  url && key ? createClient(url, key, { auth: { storageKey: "gura-phone-simulator-auth", persistSession: true, autoRefreshToken: true } }) : null;

/** Same rule as the main app: canonical +2547XXXXXXXX / +2541XXXXXXXX. */
export function normalizeKenyanPhoneNumber(input: string): string {
  const digits = input.replace(/\D/g, "");
  let canonical = digits;
  if (digits.length === 10 && digits.startsWith("0")) canonical = `254${digits.slice(1)}`;
  else if (digits.length === 9 && /^[17]/.test(digits)) canonical = `254${digits}`;
  if (!/^254[17]\d{8}$/.test(canonical)) throw new Error("Enter a valid Kenyan mobile number, for example +254 7XX XXX XXX.");
  return `+${canonical}`;
}

interface AuthState {
  configured: boolean;
  loading: boolean;
  patient: PatientProfile | null;
  signIn: (identifier: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  getToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthState | null>(null);

async function loadPatient(client: SupabaseClient, userId: string, fallbackPhone: string | null): Promise<PatientProfile> {
  const { data: profile, error: profileError } = await client.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (profileError) throw new Error(profileError.message);
  if (!profile || profile.role !== "patient") throw new Error("This phone is for patients. Sign in with a patient account.");

  const { data: row, error } = await client.from("patients").select("id, full_name, phone, email").eq("profile_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("This account is not linked to a patient record yet. Activate it with your enrollment code first.");

  const { data: appointments } = await client
    .from("appointments")
    .select("datetime, reason_for_visit, campus")
    .eq("patient_id", row.id)
    .gte("datetime", new Date().toISOString())
    .order("datetime", { ascending: true })
    .limit(1);
  const next = appointments?.[0] as { datetime: string; reason_for_visit: string | null; campus: string | null } | undefined;

  const fullName = String(row.full_name ?? "Patient");
  return {
    id: String(row.id),
    fullName,
    firstName: fullName.split(/\s+/)[0] ?? fullName,
    phone: String(row.phone ?? fallbackPhone ?? ""),
    email: (row.email as string | null) ?? null,
    nextAppointment: next ? { at: next.datetime, reason: next.reason_for_visit, campus: next.campus } : null,
    live: true,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(Boolean(supabase));
  const [patient, setPatient] = useState<PatientProfile | null>(null);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let active = true;
    void client.auth.getSession().then(async ({ data }) => {
      const user = data.session?.user;
      if (user) {
        try {
          const loaded = await loadPatient(client, user.id, user.phone ? `+${user.phone}` : null);
          if (active) setPatient(loaded);
        } catch {
          await client.auth.signOut();
        }
      }
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const signIn = useCallback(async (identifier: string, password: string) => {
    const client = supabase;
    if (!client) throw new Error("Supabase is not configured. Start local Supabase and set VITE_SUPABASE_URL in .env.local.");
    const trimmed = identifier.trim();
    const credentials = trimmed.includes("@") ? { email: trimmed, password } : { phone: normalizeKenyanPhoneNumber(trimmed), password };
    const { data, error } = await client.auth.signInWithPassword(credentials);
    if (error) throw new Error(error.message === "Invalid login credentials" ? "Wrong phone/email or password." : error.message);
    try {
      setPatient(await loadPatient(client, data.user.id, data.user.phone ? `+${data.user.phone}` : null));
    } catch (loadError) {
      await client.auth.signOut();
      throw loadError;
    }
  }, []);

  const signOut = useCallback(async () => {
    await supabase?.auth.signOut();
    setPatient(null);
  }, []);

  const getToken = useCallback(async () => {
    const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
    return data.session?.access_token ?? null;
  }, []);

  const value = useMemo(() => ({ configured: Boolean(supabase), loading, patient, signIn, signOut, getToken }), [loading, patient, signIn, signOut, getToken]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
