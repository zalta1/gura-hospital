import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CalendarDays, HeartPulse, Loader2, MessageSquareHeart, Stethoscope, Users } from "lucide-react";
import { DoctorConsole } from "@/components/care/DoctorConsole";
import { PortalShell } from "@/components/portal/PortalShell";
import { ensureDoctorSession } from "@/lib/care/api";
import { errorText } from "@/lib/care/format";

export const Route = createFileRoute("/care/doctor/$providerId")({
  component: CareDoctorPage,
});

function CareDoctorPage() {
  const { providerId } = Route.useParams();
  const session = useQuery({
    queryKey: ["care", "doctor-session", providerId],
    queryFn: () => ensureDoctorSession(providerId),
    staleTime: Infinity,
    retry: 1,
  });
  const nav = [
    { to: `/care/doctor/${providerId}`, label: "Patient follow-ups", icon: MessageSquareHeart },
    { to: "/doctor", label: "Back to My appointments", icon: CalendarDays },
    { to: "/care/doctor", label: "Switch doctor", icon: Users },
    { to: "/care", label: "Patient phones (demo)", icon: HeartPulse },
  ];

  return (
    <PortalShell
      title="Doctor Portal"
      navItems={nav}
      identity={{ name: session.data?.name ?? "Doctor", role: "physician", exitLabel: "Switch doctor", exitTo: "/care/doctor" }}
    >
      <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
        <Stethoscope className="size-4 text-gold" />
        Scoped to your assigned patients only. AI drafts never reach patients without your approval.
        {session.isLoading ? <Loader2 className="size-4 animate-spin" /> : null}
        {session.isError ? <span className="text-destructive">{errorText(session.error)}</span> : null}
      </div>
      <DoctorConsole providerId={providerId} ready={session.isSuccess} />
    </PortalShell>
  );
}
