import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/portal/auth";
import { TRACKB_CHANGE_EVENT } from "@/lib/trackb/queries";

/** Root query key for every Gura Care query. */
export const TRACKB_KEY = "trackb" as const;

/**
 * Refresh all Gura Care queries when the demo store changes (this tab or
 * another tab), so the simulator and staff pages stay in sync live.
 */
export function useTrackbLiveRefresh() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const refresh = () =>
      void queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
    window.addEventListener(TRACKB_CHANGE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(TRACKB_CHANGE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [queryClient]);
}

/** Queries wait for auth like the rest of /admin. */
export function useTrackbReady() {
  const { loading, profile } = useAuth();
  return {
    ready: !loading && Boolean(profile),
    staffName: profile?.full_name ?? "Staff",
  };
}

export function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong";
}
