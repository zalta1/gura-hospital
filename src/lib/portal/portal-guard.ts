import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { readRolePortalRow } from "@/lib/portal/auth";
import type { ProfileRole } from "@/lib/portal/local-demo";

export async function requirePortalRoles(roles: ProfileRole[], fallback = "/login") {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw redirect({ to: "/login" });
  const userId = data.session.user.id;
  const profile = await readRolePortalRow<{ role: ProfileRole }>("profiles", "role", "id", userId);
  if (!profile || !roles.includes(profile.role)) {
    throw redirect({ to: fallback });
  }
  if (profile.role === "patient") {
    const patient = await readRolePortalRow<{ id: string }>("patients", "id", "profile_id", userId);
    if (!patient) throw redirect({ to: fallback });
  }
  if (profile.role === "doctor") {
    const doctor = await readRolePortalRow<{ id: string }>("doctors", "id", "profile_id", userId);
    if (!doctor) throw redirect({ to: fallback });
  }
}
