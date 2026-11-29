import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { lookupCareProvider } from "@/lib/care/api";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/portal/auth";
import { isLocalPortalDemo, slugForDoctorId } from "@/lib/portal/local-demo";

export const Route = createFileRoute("/doctor/care")({
  component: DoctorCareRedirect,
});


async function fetchPortalDoctor(doctorId: string): Promise<{ slug?: string | null; name?: string | null } | null> {
  const query = supabase.from("doctors") as unknown as {
    select: (cols: string) => { eq: (col: string, val: string) => { maybeSingle: () => Promise<{ data: { slug?: string | null; name?: string | null } | null }> } };
  };
  const { data } = await query.select("slug, name").eq("id", doctorId).maybeSingle();
  return data ?? null;
}

function DoctorCareRedirect() {
  const { profile, doctorId, loading } = useAuth();
  const navigate = useNavigate();
  const ran = useRef(false);

  useEffect(() => {
    if (loading || ran.current) return;
    ran.current = true;
    let cancelled = false;

    async function openConsole() {
      let slug = doctorId ? slugForDoctorId(doctorId) : null;
      let name = profile?.full_name ?? null;
      if (!slug && doctorId && !isLocalPortalDemo()) {
        const row = await fetchPortalDoctor(doctorId);
        slug = row?.slug ?? null;
        if (row?.name) name = row.name;
      }
      try {
        const hit = await lookupCareProvider({
          slug: slug ?? undefined,
          email: profile?.email ?? undefined,
          name: name ?? undefined,
        });
        if (!cancelled) {
          await navigate({ to: "/care/doctor/$providerId", params: { providerId: String(hit.provider_id) } });
        }
      } catch {
        if (!cancelled) await navigate({ to: "/care/doctor" });
      }
    }

    void openConsole();
    return () => {
      cancelled = true;
    };
  }, [loading, doctorId, profile, navigate]);

  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin text-gold" /> Opening your patient follow-ups…
    </p>
  );
}
