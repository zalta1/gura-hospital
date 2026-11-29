import { Link, Outlet, createFileRoute, useRouterState } from "@tanstack/react-router";
import { HeartPulse } from "lucide-react";

export const Route = createFileRoute("/care")({
  head: () => ({ meta: [{ title: "Gura Care Connect (demo)" }] }),
  component: CareLayout,
});

function CareLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // The doctor console uses the Gura doctor-portal shell (sidebar + header), not the demo header.
  if (/^\/care\/doctor\/[^/]+/.test(pathname)) return <Outlet />;
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <header className="flex items-center justify-between border-b border-primary/20 bg-primary px-4 py-2.5 text-primary-foreground">
        <Link to="/care" className="flex items-center gap-2">
          <HeartPulse className="size-5 text-gold" />
          <span className="font-display text-lg">Gura Care Connect</span>
          <span className="rounded-full bg-gold/20 px-2 py-0.5 text-[10px] uppercase tracking-wider text-gold">
            Demo · synthetic data
          </span>
        </Link>
        <nav className="flex items-center gap-4 text-sm text-primary-foreground/80">
          <Link to="/care" className="hover:text-primary-foreground" activeOptions={{ exact: true }}>
            Patients
          </Link>
          <Link to="/care/doctor" className="hover:text-primary-foreground">
            Doctors
          </Link>
          <Link to="/" className="hover:text-primary-foreground">
            Gura Hospital
          </Link>
        </nav>
      </header>
      <div className="flex-1">
        <Outlet />
      </div>
    </div>
  );
}
