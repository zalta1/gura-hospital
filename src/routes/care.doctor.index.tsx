import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, Loader2, Users } from "lucide-react";
import { toast } from "sonner";
import { listDemoDoctors, startDoctorSession } from "@/lib/care/api";
import { errorText, initials } from "@/lib/care/format";

export const Route = createFileRoute("/care/doctor/")({
  component: CareDoctorPicker,
});

function CareDoctorPicker() {
  const navigate = useNavigate();
  const doctors = useQuery({ queryKey: ["care", "demo-doctors"], queryFn: listDemoDoctors, refetchInterval: 5000 });
  const enter = useMutation({
    mutationFn: (providerId: string) => startDoctorSession(providerId),
    onSuccess: (s) =>
      void navigate({ to: "/care/doctor/$providerId", params: { providerId: String(s.provider_id) } }),
    onError: (e) => toast.error("Could not open doctor console", { description: errorText(e) }),
  });

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <Link to="/care" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <ArrowLeft className="size-4" /> Patient picker
      </Link>
      <h1 className="mt-2 font-display text-3xl text-primary">Doctor console</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Pick a demo doctor to open their Care Connect inbox. AI drafts never reach patients without approval.
      </p>

      {doctors.isLoading ? (
        <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading doctors…
        </p>
      ) : doctors.isError ? (
        <div className="mt-6 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load demo doctors: {errorText(doctors.error)}
        </div>
      ) : (
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[...(doctors.data ?? [])]
            .sort((a, b) => b.open_alerts - a.open_alerts || b.patient_count - a.patient_count)
            .map((d) => (
              <button
                key={d.provider_id}
                type="button"
                disabled={enter.isPending}
                onClick={() => enter.mutate(String(d.provider_id))}
                className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-gold hover:shadow-md disabled:opacity-60"
              >
                <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
                  {initials(d.name)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{d.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{d.specialty}</p>
                  <div className="mt-1.5 flex gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                      <Users className="size-3" /> {d.patient_count} patients
                    </span>
                    {d.open_alerts > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 font-semibold text-destructive">
                        <AlertTriangle className="size-3" /> {d.open_alerts} open alert{d.open_alerts === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </div>
                </div>
                {enter.isPending && enter.variables === String(d.provider_id) ? (
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                ) : null}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
