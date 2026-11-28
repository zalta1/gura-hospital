import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { BedDouble, Loader2, Smartphone, Stethoscope } from "lucide-react";
import { toast } from "sonner";
import { listDemoPatients, startPatientSession } from "@/lib/care/api";
import { errorText, initials } from "@/lib/care/format";

export const Route = createFileRoute("/care/")({
  component: CarePatientPicker,
});

function CarePatientPicker() {
  const navigate = useNavigate();
  const patients = useQuery({ queryKey: ["care", "demo-patients"], queryFn: listDemoPatients });
  const enter = useMutation({
    mutationFn: (patientId: string) => startPatientSession(patientId),
    onSuccess: (s) => void navigate({ to: "/care/patient/$patientId", params: { patientId: String(s.patient_id) } }),
    onError: (e) => toast.error("Could not open patient phone", { description: errorText(e) }),
  });

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-gold">Gura Hospital</p>
          <h1 className="font-display text-3xl text-primary">Gura Care Connect</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            After a visit, patients chat with their treating doctor and complete short wellness checks from their
            phone. Pick a demo patient to open their phone. All people and records are fictional.
          </p>
        </div>
        <Link
          to="/care/doctor"
          className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          <Stethoscope className="size-4" /> I&apos;m a doctor
        </Link>
      </div>

      {patients.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading demo patients…
        </p>
      ) : patients.isError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load demo patients: {errorText(patients.error)}. Is the API running and seeded
          (<code>python -m app.seed_care</code>)?
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(patients.data ?? []).map((p) => (
            <button
              key={p.patient_id}
              type="button"
              disabled={enter.isPending}
              onClick={() => enter.mutate(String(p.patient_id))}
              className="group flex flex-col rounded-xl border border-border bg-card p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-gold hover:shadow-md disabled:opacity-60"
            >
              <div className="flex items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                  {initials(p.name)}
                </div>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">{p.name}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">{p.mrn}</p>
                </div>
              </div>
              <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                <p className="flex items-center gap-1.5">
                  <Stethoscope className="size-3.5 text-gold" />
                  <span className="truncate">
                    {p.doctor_name} · {p.doctor_specialty}
                  </span>
                </p>
                <p className="flex items-center gap-1.5">
                  <BedDouble className="size-3.5 text-gold" />
                  <span className="truncate">{p.ward}</span>
                </p>
                <p className="line-clamp-2">{p.visit_reason}</p>
              </div>
              <span className="mt-3 flex items-center gap-1 text-xs font-semibold text-primary group-hover:text-gold">
                <Smartphone className="size-3.5" />
                {enter.isPending && enter.variables === String(p.patient_id) ? "Opening…" : "Open phone"}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
