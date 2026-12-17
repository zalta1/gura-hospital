import { Outlet, createFileRoute } from "@tanstack/react-router";
import { FlaskConical } from "lucide-react";
import { PortalShell } from "@/components/portal/PortalShell";
import { requirePortalRoles } from "@/lib/portal/portal-guard";

export const Route = createFileRoute("/lab")({
  beforeLoad: () => requirePortalRoles(["lab"]),
  component: LabLayout,
});

function LabLayout() {
  return (
    <PortalShell title="Laboratory" navItems={[{ to: "/lab", label: "Incoming orders", icon: FlaskConical }]}>
      <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
        <FlaskConical className="size-4 text-gold" />
        Paid orders only. Ticket, name, date of birth, tests, and the ordering doctor. Diagnoses and clinical notes stay on the doctor chart.
      </div>
      <Outlet />
    </PortalShell>
  );
}
