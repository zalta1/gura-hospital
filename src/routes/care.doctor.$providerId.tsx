import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Loader2, Stethoscope } from "lucide-react";
import { DoctorConsole } from "@/components/care/DoctorConsole";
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

  return (
    <div>
      <div className="flex h-14 items-center justify-between bg-card px-4">
        <div className="flex items-center gap-3">
          <Link to="/care/doctor" className="text-muted-foreground hover:text-primary" aria-label="Back to doctors">
            <ArrowLeft className="size-4" />
          </Link>
          <Stethoscope className="size-5 text-gold" />
          <div>
            <p className="text-sm font-semibold leading-tight">{session.data?.name ?? "Doctor console"}</p>
            <p className="text-[11px] text-muted-foreground">
              Care Connect inbox · AI drafts require your approval before patients see them
            </p>
          </div>
        </div>
        {session.isLoading ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null}
        {session.isError ? <p className="text-xs text-destructive">{errorText(session.error)}</p> : null}
      </div>
      <DoctorConsole providerId={providerId} ready={session.isSuccess} />
    </div>
  );
}
