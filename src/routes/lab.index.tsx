import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  labCallPatient,
  labCollectSample,
  labConfirmIdentity,
  labEnterResult,
  labIncomingQueue,
  labRejectSample,
  labSeniorReview,
  labSubmitResults,
  type LabQueueOrder,
} from "@/lib/lab/api";
import { formatKenyanPrice } from "@/lib/payments/money";

export const Route = createFileRoute("/lab/")({
  head: () => ({ meta: [{ title: "Laboratory queue | Gura Hospital" }] }),
  component: LabQueuePage,
});

const FLAGS = ["normal", "low", "high", "critical"] as const;

function LabQueuePage() {
  const queryClient = useQueryClient();
  const { data, error, isLoading } = useQuery({
    queryKey: ["lab-queue"],
    queryFn: labIncomingQueue,
    refetchInterval: 4000,
  });
  const level = data?.level === "senior" ? "Senior Lab Technician" : "Lab Technician";

  return (
    <div className="space-y-4" data-testid="lab-portal">
      <div>
        <p className="eyebrow">Incoming</p>
        <h1 className="mt-1 text-2xl text-primary">Paid laboratory orders</h1>
        <p className="mt-1 text-sm text-muted-foreground">Signed in as {level}. Unpaid orders stay off this list.</p>
      </div>
      {error ? <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load the queue."}</p> : null}
      {isLoading ? <p className="text-sm text-muted-foreground">Loading the queue…</p> : null}
      <div className="space-y-3" data-testid="lab-incoming-queue">
        {(data?.orders ?? []).length === 0 && !isLoading ? (
          <p className="rounded-lg border border-border bg-card px-4 py-8 text-sm text-muted-foreground">No paid orders are waiting.</p>
        ) : (
          (data?.orders ?? []).map((order) => (
            <LabOrderCard
              key={order.id}
              order={order}
              senior={data?.level === "senior"}
              onChanged={() => void queryClient.invalidateQueries({ queryKey: ["lab-queue"] })}
            />
          ))
        )}
      </div>
    </div>
  );
}

function LabOrderCard({ order, senior, onChanged }: { order: LabQueueOrder; senior: boolean; onChanged: () => void }) {
  const [match, setMatch] = useState("");
  const [reason, setReason] = useState("");
  const [returnNote, setReturnNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { value: string; unit: string; range: string; flag: string }>>({});

  const run = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => action(),
    onSuccess: () => {
      setError(null);
      onChanged();
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "That step could not be saved."),
  });

  function draft(itemId: string, item: LabQueueOrder["items"][number]) {
    return drafts[itemId] ?? {
      value: item.result?.value ?? "",
      unit: item.result?.unit ?? item.unit ?? "",
      range: item.result?.referenceRange ?? item.referenceRange ?? "",
      flag: item.result?.flag ?? "normal",
    };
  }

  const canCollect = order.status === "paid" || order.status === "sample_rejected";
  const canResult = ["sample_collected", "in_progress", "correction_requested"].includes(order.status) || (senior && order.status === "pending_senior_approval");

  return (
    <article className="space-y-3 rounded-lg border border-border bg-card p-4 shadow-card" data-testid="lab-order">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-2xl font-bold tracking-[0.12em] text-primary">{order.ticketCode}</p>
          <p className="text-lg font-medium">{order.patientName}</p>
          <p className="text-sm text-muted-foreground">DOB {order.dob ?? "not recorded"} · {order.orderingDoctor} · {order.priority === "urgent" ? "Urgent / STAT" : "Routine"} · {formatKenyanPrice(order.amountKsh)}</p>
        </div>
        <span className="rounded-full border border-border px-2.5 py-0.5 text-xs capitalize">{order.status.replaceAll("_", " ")}</span>
      </div>
      <ul className="text-sm text-muted-foreground">
        {order.items.map((item) => (
          <li key={item.id}>{item.name}{item.caution ? ` — ${item.caution}` : ""}</li>
        ))}
      </ul>
      {order.sampleAccession ? <p className="text-sm">Accession <span className="font-mono">{order.sampleAccession}</span></p> : null}
      {order.rejectionReason ? <p className="text-sm text-destructive">Redraw: {order.rejectionReason}</p> : null}
      {order.seniorNote ? <p className="text-sm">Senior note: {order.seniorNote}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="gold" data-testid="lab-call-patient" disabled={run.isPending} onClick={() => run.mutate(async () => {
          const called = await labCallPatient(order.id);
          setMessage(called.announcement);
        })}>
          Call to lab
        </Button>
      </div>
      {message ? <p className="text-sm" data-testid="lab-announcement">{message}</p> : null}
      {canCollect ? (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <Input value={match} onChange={(event) => setMatch(event.target.value)} placeholder="Patient name or DOB (YYYY-MM-DD)" data-testid="lab-identity" autoComplete="off" />
          <Button type="button" size="sm" data-testid="lab-confirm-identity" disabled={run.isPending} onClick={() => run.mutate(() => labConfirmIdentity(order.id, match))}>
            Confirm identity
          </Button>
          <Button type="button" size="sm" variant="outlineNavy" data-testid="lab-collect-sample" disabled={run.isPending || !order.identityConfirmed} onClick={() => run.mutate(async () => {
            const sample = await labCollectSample(order.id);
            setMessage(`Sample ${sample.accession} collected.`);
          })}>
            Mark sample collected
          </Button>
        </div>
      ) : null}
      {canResult ? (
        <div className="space-y-3 border-t border-border pt-3" data-testid="lab-result-entry">
          {order.items.map((item) => {
            const row = draft(item.id, item);
            return (
              <div key={item.id} className="grid gap-2 sm:grid-cols-4">
                <p className="sm:col-span-4 text-sm font-medium">{item.name}</p>
                <Input value={row.value} placeholder="Value" aria-label={`${item.name} value`} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...row, value: event.target.value } }))} />
                <Input value={row.unit} placeholder="Unit" aria-label={`${item.name} unit`} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...row, unit: event.target.value } }))} />
                <Input value={row.range} placeholder="Reference range" aria-label={`${item.name} range`} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...row, range: event.target.value } }))} />
                <select className="h-9 rounded-md border border-border bg-card px-2 text-sm" aria-label={`${item.name} flag`} value={row.flag} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...row, flag: event.target.value } }))}>
                  {FLAGS.map((flag) => <option key={flag} value={flag}>{flag}</option>)}
                </select>
                <Button type="button" size="sm" className="sm:col-span-4" data-testid="lab-save-result" disabled={run.isPending} onClick={() => run.mutate(() => labEnterResult({ itemId: item.id, value: row.value, unit: row.unit, referenceRange: row.range, flag: row.flag }))}>
                  Save result version
                </Button>
              </div>
            );
          })}
          <Button type="button" variant="gold" data-testid="lab-submit-results" disabled={run.isPending} onClick={() => run.mutate(() => labSubmitResults(order.id))}>
            {senior ? "Verify and forward to doctor" : "Submit for senior approval"}
          </Button>
          {order.status === "sample_collected" || order.status === "in_progress" ? (
            <div className="flex flex-wrap gap-2">
              <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Redraw reason" className="max-w-sm" />
              <Button type="button" size="sm" variant="outline" data-testid="lab-reject-sample" disabled={run.isPending} onClick={() => run.mutate(() => labRejectSample(order.id, reason))}>
                Reject sample
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {senior && order.status === "pending_senior_approval" ? (
        <div className="space-y-2 border-t border-border pt-3" data-testid="senior-approval">
          <Label htmlFor={`return-${order.id}`}>Correction note</Label>
          <Input id={`return-${order.id}`} value={returnNote} onChange={(event) => setReturnNote(event.target.value)} placeholder="What should be corrected" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="gold" data-testid="senior-approve" disabled={run.isPending} onClick={() => run.mutate(() => labSeniorReview(order.id, "approve", ""))}>
              Approve and forward
            </Button>
            <Button type="button" variant="outlineNavy" data-testid="senior-return" disabled={run.isPending} onClick={() => run.mutate(() => labSeniorReview(order.id, "return", returnNote))}>
              Send back
            </Button>
          </div>
        </div>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </article>
  );
}
