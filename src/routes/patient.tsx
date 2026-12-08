import { Outlet, createFileRoute, redirect, useRouterState } from "@tanstack/react-router";
import { PatientPortalProvider } from "@/components/patient/PatientPortalProvider";
import { PatientShell } from "@/components/patient/PatientShell";
import { requirePortalRoles } from "@/lib/portal/portal-guard";

export const Route = createFileRoute("/patient")({
  beforeLoad: ({ location }) => {
    if (location.pathname === "/patient/sign-in") throw redirect({ to: "/login" });
    return requirePortalRoles(["patient"]);
  },
  component: PatientLayout,
});

function PatientLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (pathname === "/patient/sign-in") return null;
  return (
    <PatientPortalProvider>
      <PatientShell>
        <Outlet />
      </PatientShell>
    </PatientPortalProvider>
  );
}
