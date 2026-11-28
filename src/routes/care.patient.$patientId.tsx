import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Loader2 } from "lucide-react";
import { PhoneSimulator } from "@/components/care/PhoneSimulator";
import { ensurePatientSession, getMe, getMyMessages } from "@/lib/care/api";
import { errorText } from "@/lib/care/format";

export const Route = createFileRoute("/care/patient/$patientId")({
  component: CarePatientPortal,
});

function CarePatientPortal() {
  const { patientId } = Route.useParams();

  // Re-mint a demo session if this tab doesn't hold one for this patient (e.g. direct link / refresh).
  const session = useQuery({
    queryKey: ["care", "patient-session", patientId],
    queryFn: () => ensurePatientSession(patientId),
    staleTime: Infinity,
    retry: 1,
  });
  const ready = session.isSuccess;

  const me = useQuery({ queryKey: ["care", "me", patientId], queryFn: getMe, enabled: ready });
  const messages = useQuery({
    queryKey: ["care", "me", "messages", patientId],
    queryFn: getMyMessages,
    enabled: ready,
    refetchInterval: 3000,
  });

  const error = session.error ?? me.error ?? messages.error;

  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-4 py-8 lg:grid-cols-[1fr_380px]">
      <div className="space-y-4">
        <Link to="/care" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
          <ArrowLeft className="size-4" /> All demo patients
        </Link>
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-gold">Patient view</p>
          <h1 className="font-display text-3xl text-primary">{me.data?.patient.name ?? "Patient phone"}</h1>
          {me.data ? (
            <p className="font-mono text-xs text-muted-foreground">{me.data.patient.mrn}</p>
          ) : null}
        </div>
        {me.data ? (
          <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-card p-4 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Treating doctor</dt>
              <dd className="font-medium">{me.data.doctor.name}</dd>
              <dd className="text-xs text-muted-foreground">{me.data.doctor.specialty}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Ward</dt>
              <dd className="font-medium">{me.data.ward}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs text-muted-foreground">Reason for visit</dt>
              <dd>{me.data.visit_reason}</dd>
            </div>
          </dl>
        ) : null}
        <div className="rounded-xl border border-gold/40 bg-gold/10 p-4 text-sm text-foreground">
          <p className="font-semibold">How this demo works</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            <li>Chat with your doctor from the phone on the right. New replies appear automatically.</li>
            <li>
              Tap <strong>Wellness check</strong> to answer a few quick questions. Your doctor reviews the answers.
            </li>
            <li>Open the doctor console in another tab to reply as the doctor.</li>
            <li>This service does not give a diagnosis. In an emergency call 999.</li>
          </ul>
        </div>
        {error ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {errorText(error)}
          </div>
        ) : null}
      </div>
      <div>
        {session.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Opening phone…
          </p>
        ) : (
          <PhoneSimulator me={me.data} messages={messages.data ?? []} />
        )}
      </div>
    </div>
  );
}
