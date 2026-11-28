import { Link, Outlet, createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  AlertTriangle,
  ClipboardList,
  KeyRound,
  LayoutDashboard,
  Package,
  Receipt,
  Users,
  CalendarDays,
  HeartHandshake,
  Siren,
  Tent,
  Smartphone,
} from "lucide-react";
import { PortalShell } from "@/components/portal/PortalShell";
import { Toaster } from "@/components/ui/sonner";
import { requirePortalRoles } from "@/lib/portal/portal-guard";
import { useAuth } from "@/lib/portal/auth";

const adminNav = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard },
  { to: "/admin/appointments", label: "Appointments", icon: CalendarDays },
  { to: "/admin/ai-activity", label: "AI Activity", icon: Activity },
  { to: "/admin/escalations", label: "Escalation Queue", icon: AlertTriangle },
  { to: "/admin/staff", label: "Staff & Scheduling", icon: Users },
  { to: "/admin/billing", label: "Billing", icon: Receipt },
  { to: "/admin/inventory", label: "Inventory", icon: Package },
  { to: "/admin/audit", label: "Audit Log", icon: ClipboardList },
];

// Gura Care (Track B) — patient outreach & follow-up module
const guraCareNav = [
  { to: "/admin/outreach", label: "Outreach", icon: HeartHandshake, group: "Gura Care" },
  { to: "/admin/alerts", label: "Alerts", icon: Siren, group: "Gura Care" },
  { to: "/admin/camps", label: "Health Camps", icon: Tent, group: "Gura Care" },
  { to: "/admin/simulator", label: "Simulator (demo)", icon: Smartphone, group: "Gura Care" },
];

const demoAccountsNav = { to: "/admin/demo-accounts", label: "Demo accounts", icon: KeyRound };

export const Route = createFileRoute("/admin")({
  beforeLoad: () => requirePortalRoles(["admin", "staff"]),
  component: AdminLayout,
});

function AdminLayout() {
  const { profile, loading } = useAuth();
  const navItems = [...adminNav, ...(profile?.role === "admin" ? [demoAccountsNav] : []), ...guraCareNav];
  return (
    <PortalShell title="Admin Dashboard" navItems={navItems}>
      <Toaster richColors closeButton position="top-right" />
      {!loading && !profile ? (
        <p className="text-sm text-muted-foreground">
          Sign in as admin to load hospital-wide activity.{" "}
          <Link to="/login" className="text-gold underline">
            Open sign-in
          </Link>
        </p>
      ) : (
        <Outlet />
      )}
    </PortalShell>
  );
}
