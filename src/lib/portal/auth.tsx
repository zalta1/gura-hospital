import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Profile, ProfileRole } from "@/lib/portal/local-demo";
import { isEmailIdentifier, normalizeKenyanPhoneNumber } from "@/lib/portal/kenya-phone";

export type { Profile, ProfileRole } from "@/lib/portal/local-demo";

type AuthContextValue = {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  doctorId: string | null;
  patientId: string | null;
  loading: boolean;
  signIn: (identifier: string, password: string) => Promise<Profile>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

type RolePortalTable = "profiles" | "doctors" | "patients";
type RolePortalQueryClient = {
  from(table: RolePortalTable): {
    select(columns: string): {
      eq(column: string, value: string): {
        maybeSingle(): Promise<{ data: unknown; error: { message: string } | null }>;
      };
    };
  };
};

// This narrow adapter avoids relying on stale generated PostgREST helper types
// for the three security-critical role/link lookups. Supabase still enforces RLS.
const rolePortalDb = supabase as unknown as RolePortalQueryClient;

export async function readRolePortalRow<T>(
  table: RolePortalTable,
  columns: string,
  filter: string,
  userId: string,
): Promise<T | null> {
  const { data, error } = await rolePortalDb.from(table).select(columns).eq(filter, userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data as T | null;
}

async function loadProfile(userId: string): Promise<{ profile: Profile; doctorId: string | null; patientId: string | null }> {
  const profile = await readRolePortalRow<Profile>("profiles", "id, email, full_name, role", "id", userId);
  if (!profile) throw new Error("No profile found for this account. Ask an administrator to assign a role.");

  let doctorId: string | null = null;
  let patientId: string | null = null;
  if (profile.role === "doctor") {
    const doctor = await readRolePortalRow<{ id: string }>("doctors", "id", "profile_id", userId);
    doctorId = doctor?.id ?? null;
  }
  if (profile.role === "patient") {
    const patient = await readRolePortalRow<{ id: string }>("patients", "id", "profile_id", userId);
    patientId = patient?.id ?? null;
  }
  return { profile, doctorId, patientId };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [patientId, setPatientId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const applySession = useCallback(async (next: Session | null) => {
    setSession(next);
    setUser(next?.user ?? null);
    if (!next?.user) {
      setProfile(null); setDoctorId(null); setPatientId(null);
      return;
    }
    try {
      const loaded = await loadProfile(next.user.id);
      setProfile(loaded.profile); setDoctorId(loaded.doctorId); setPatientId(loaded.patientId);
    } catch (error) {
      setProfile(null); setDoctorId(null); setPatientId(null);
      throw error;
    }
  }, []);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    await applySession(data.session);
  }, [applySession]);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (mounted) await applySession(data.session);
      } catch (error) {
        console.error("[portal auth]", error);
        if (mounted) { setSession(null); setUser(null); setProfile(null); setDoctorId(null); setPatientId(null); }
      } finally { if (mounted) setLoading(false); }
    })();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      window.setTimeout(() => {
        void applySession(next).catch((error) => console.error("[portal auth]", error)).finally(() => setLoading(false));
      }, 0);
    });
    return () => { mounted = false; sub.subscription.unsubscribe(); };
  }, [applySession]);

  const signIn = useCallback(async (identifier: string, password: string) => {
    const normalizedIdentifier = identifier.trim();
    const credentials = isEmailIdentifier(normalizedIdentifier)
      ? { email: normalizedIdentifier, password }
      : { phone: normalizeKenyanPhoneNumber(normalizedIdentifier), password };
    const { data, error } = await supabase.auth.signInWithPassword(credentials);
    if (error) throw error;
    if (!data.user || !data.session) throw new Error("Sign-in failed.");
    const loaded = await loadProfile(data.user.id);
    setSession(data.session); setUser(data.user); setProfile(loaded.profile); setDoctorId(loaded.doctorId); setPatientId(loaded.patientId);
    return loaded.profile;
  }, []);

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    setSession(null); setUser(null); setProfile(null); setDoctorId(null); setPatientId(null);
  }, []);

  const value = useMemo(() => ({ user, session, profile, doctorId, patientId, loading, signIn, signOut, refresh }), [user, session, profile, doctorId, patientId, loading, signIn, signOut, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
