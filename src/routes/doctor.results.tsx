import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  acknowledgeCritical,
  approveLabCall,
  claimLabReview,
  dispatchResultSms,
  doctorCriticalAlerts,
  doctorLabInbox,
  releaseLabResults,
  type DoctorLabOrder,
} from "@/lib/lab/api";

export const Route = createFileRoute("/doctor/results")({
  head: () => ({ meta: [{ title: "Results to review | Gura Hospital" }] }),
  component: DoctorResultsPage,
});

function DoctorResultsPage() {
  const queryClient = useQueryClient();
  const inbox = useQuery({ queryKey: ["doctor-lab-inbox"], queryFn: doctorLabInbox, refetchInterval: 4000 });
  const alerts = useQuery({ queryKey: ["doctor-lab-alerts"], queryFn: doctorCriticalAlerts, refetchInterval: 4000 });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["doctor-lab-inbox"] });
    void queryClient.invalidateQueries({ queryKey: ["doctor-lab-alerts"] });
    void queryClient.invalidateQueries({ queryKey: ["paid-ticket-queue"] });
  }

  return (
    <div className="space-y-4" data-testid="doctor-results">
      <div>
        <p className="eyebrow">Laboratory</p>
        <h1 className="mt-1 text-2xl text-primary">Results to review</h1>
        <p className="mt-1 text-sm text-muted-foreground">Orders the laboratory has forwarded. If the ordering doctor is off shift, an on-shift doctor in that department can claim them.</p>
      </div>
      {(alerts.data ?? []).length > 0 ? (
        <div className="space-y-2 rounded-lg border border-destructive bg-destructive/10 px-4 py-3" data-testid="critical-alert" role="alert">
          <p className="font-semibold text-destructive">Critical laboratory value</p>
          {(alerts.data ?? []).map((alert) => (
            <div key={alert.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <p>{alert.ticketCode} · {alert.patientName}</p>
              <Button type="button" size="sm" variant="destructive" data-testid="acknowledge-critical" onClick={() => void acknowledgeCritical(alert.id).then(refresh)}>
                Acknowledge
              </Button>
            </div>
          ))}
        </div>
      ) : null}
      {inbox.error ? <p className="text-sm text-destructive">{inbox.error instanceof Error ? inbox.error.message : "Could not load results."}</p> : null}
      {inbox.isLoading ? <p className="text-sm text-muted-foreground">Loading results…</p> : null}
      {(inbox.data ?? []).length === 0 && !inbox.isLoading ? (
        <p className="rounded-lg border border-border bg-card px-4 py-8 text-sm text-muted-foreground">No laboratory results are waiting for review.</p>
      ) : (
        (inbox.data ?? []).map((order) => <ReviewCard key={order.id} order={order} onChanged={refresh} />)
      )}
    </div>
  );
}

function ReviewCard({ order, onChanged }: { order: DoctorLabOrder; onChanged: () => void }) {
  const [conclusion, setConclusion] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => action(),
    onSuccess: () => {
      setError(null);
      onChanged();
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "That step could not be saved."),
  });

  return (
    <article className="space-y-3 rounded-lg border border-border bg-card p-4 shadow-card" data-testid="result-to-review">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-xl font-bold tracking-[0.12em] text-primary">{order.ticketCode}</p>
          <p className="font-medium">{order.patientName}</p>
          <p className="text-sm text-muted-foreground">{order.orderingDoctorName} · {order.priority === "urgent" ? "Urgent / STAT" : "Routine"}{order.mine ? "" : " · Covering review"}</p>
        </div>
        {order.critical ? <span className="rounded-full bg-destructive px-2.5 py-0.5 text-xs font-semibold text-white">Critical</span> : null}
      </div>
      {order.clinicalNote ? <p className="text-sm">Order note: {order.clinicalNote}</p> : null}
      <ul className="space-y-2">
        {order.items.map((item) => (
          <li key={item.name} className="flex flex-wrap items-center justify-between gap-2 border border-border px-3 py-2 text-sm">
            <span>{item.name}</span>
            <span>
              {item.value}
              {item.unit ? ` ${item.unit}` : ""} · range {item.referenceRange || "—"} · <span className={item.flag === "critical" ? "font-semibold text-destructive" : ""}>{item.flag}</span>
            </span>
          </li>
        ))}
      </ul>
      {!order.mine ? (
        <Button type="button" size="sm" variant="outlineNavy" disabled={run.isPending} onClick={() => run.mutate(() => claimLabReview(order.id))}>
          Claim review
        </Button>
      ) : null}
      <Textarea value={conclusion} onChange={(event) => setConclusion(event.target.value)} placeholder="Plain-language conclusion and plan for the patient" data-testid="doctor-conclusion" />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="gold" data-testid="approve-release" disabled={run.isPending} onClick={() => run.mutate(async () => {
          await releaseLabResults(order.id, conclusion);
          await dispatchResultSms();
          setMessage("Released to the patient. A results-ready message is queued.");
          setConclusion("");
        })}>
          Approve & release to patient
        </Button>
        <Button type="button" variant="outlineNavy" data-testid="approve-call" disabled={run.isPending} onClick={() => run.mutate(async () => {
          const placed = await approveLabCall(order.id);
          setMessage(`${placed.ticketCode} is back in the queue after ${placed.waitingAhead} waiting patient${placed.waitingAhead === 1 ? "" : "s"}. Call the ticket when it is their turn.`);
        })}>
          Approve call
        </Button>
      </div>
      {message ? <p className="text-sm text-primary" data-testid="review-message">{message}</p> : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </article>
  );
}
