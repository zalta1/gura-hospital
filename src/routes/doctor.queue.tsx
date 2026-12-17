import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/portal/auth";
import { OrderLabTests } from "@/components/lab/OrderLabTests";
import { listVisitTariffs } from "@/lib/payments/checkout";

export const Route = createFileRoute("/doctor/queue")({
  head: () => ({
    meta: [{ title: "Paid tickets | Gura Hospital" }],
  }),
  component: PaidTicketQueue,
});

type QueueRow = {
  ticket_id: string;
  public_code: string;
  patient_name: string;
  relationship: string;
  dependent: boolean;
  tariff_name: string;
  department_code: string;
  department_name: string;
  channel: string;
  status: string;
  issued_at: string;
  scheduled_visit_at: string | null;
};

const RELATIONSHIP_LABEL: Record<string, string> = {
  myself: "Myself",
  child: "Child",
  sister: "Sister",
  brother: "Brother",
  mother: "Mother",
  father: "Father",
  grandparent: "Grandparent",
  friend: "Friend",
  other: "Other",
};

async function loadQueue(department: string): Promise<QueueRow[]> {
  const { data, error } = await supabase.rpc("list_paid_ticket_queue", {
    p_department: department || null,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as QueueRow[];
}

function PaidTicketQueue() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [department, setDepartment] = useState("");
  const [banner, setBanner] = useState<QueueRow | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const { data: tariffs } = useQuery({
    queryKey: ["visit-tariffs"],
    queryFn: listVisitTariffs,
  });
  const { data, error, isLoading } = useQuery({
    queryKey: ["paid-ticket-queue", department],
    queryFn: () => loadQueue(department),
    refetchInterval: 3000,
  });

  useEffect(() => {
    if (!data) return;
    if (seen.current === null) {
      seen.current = new Set(data.map((row) => row.ticket_id));
      return;
    }
    const fresh = data.filter((row) => row.status === "waiting" && !seen.current?.has(row.ticket_id));
    for (const row of data) seen.current.add(row.ticket_id);
    const newest = fresh[0];
    if (newest) setBanner(newest);
  }, [data]);

  const callTicket = useMutation({
    mutationFn: async (ticketId: string) => {
      const token = session?.access_token;
      if (!token) throw new Error("Sign in again to call a ticket.");
      const response = await fetch("/api/queue/call", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ticketId }),
      });
      const body = (await response.json()) as { ok?: boolean; error?: string; announcement?: string };
      if (!response.ok || !body.ok) throw new Error(body.error || "This ticket cannot be called.");
      return body.announcement ?? "Called";
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["paid-ticket-queue"] });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Waiting bay</p>
          <h1 className="mt-1 text-2xl text-primary">Paid tickets queue</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Online bookings and walk-in booth tickets that have been paid. Call a ticket to announce it and send the SMS.
          </p>
        </div>
        <label className="text-sm">
          <span className="mb-1 block text-muted-foreground">Department</span>
          <select
            className="h-10 min-w-56 rounded-md border border-border bg-card px-3"
            value={department}
            data-testid="queue-department"
            onChange={(event) => {
              seen.current = null;
              setDepartment(event.target.value);
            }}
          >
            <option value="">All services</option>
            {(tariffs ?? []).map((tariff) => (
              <option key={tariff.id} value={tariff.code}>
                {tariff.department_name || tariff.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {banner ? (
        <div className="flex items-start justify-between gap-4 rounded-lg border border-gold bg-surface px-4 py-3" data-testid="new-ticket-banner" role="status">
          <p className="text-sm">
            <span className="font-semibold text-primary">New paid ticket. </span>
            {banner.public_code} · {banner.patient_name} · {banner.tariff_name} · {banner.channel === "walk_in" ? "Walk-in" : "Online"}
          </p>
          <button type="button" className="text-sm font-semibold text-primary" onClick={() => setBanner(null)}>
            Dismiss
          </button>
        </div>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load the queue."}</p> : null}
      {callTicket.error ? <p className="text-sm text-destructive">{callTicket.error instanceof Error ? callTicket.error.message : "Could not call the ticket."}</p> : null}
      {isLoading ? <p className="text-sm text-muted-foreground">Loading the queue…</p> : null}

      <div className="divide-y divide-border rounded-lg border border-border bg-card shadow-card" data-testid="paid-ticket-queue">
        {(data ?? []).length === 0 && !isLoading ? (
          <p className="px-4 py-8 text-sm text-muted-foreground">No paid tickets are waiting.</p>
        ) : (
          (data ?? []).map((row) => (
            <QueueCard
              key={row.ticket_id}
              row={row}
              calling={callTicket.isPending && callTicket.variables === row.ticket_id}
              onCall={() => callTicket.mutate(row.ticket_id)}
            />
          ))
        )}
      </div>
    </div>
  );
}

function QueueCard({
  row,
  calling,
  onCall,
}: {
  row: QueueRow;
  calling: boolean;
  onCall: () => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [temperature, setTemperature] = useState("");
  const [pulse, setPulse] = useState("");
  const [systolic, setSystolic] = useState("");
  const [diastolic, setDiastolic] = useState("");
  const [spo2, setSpo2] = useState("");
  const [notes, setNotes] = useState("");
  const [vitalsMessage, setVitalsMessage] = useState<string | null>(null);

  async function saveVitals(event: React.FormEvent) {
    event.preventDefault();
    setVitalsMessage(null);
    const { error } = await supabase.rpc("record_visit_vitals", {
      p_ticket_id: row.ticket_id,
      ...(temperature.trim() ? { p_temperature_c: Number(temperature) } : {}),
      ...(pulse.trim() ? { p_pulse_bpm: Number(pulse) } : {}),
      ...(systolic.trim() ? { p_systolic_bp: Number(systolic) } : {}),
      ...(diastolic.trim() ? { p_diastolic_bp: Number(diastolic) } : {}),
      ...(spo2.trim() ? { p_spo2_percent: Number(spo2) } : {}),
      ...(notes.trim() ? { p_notes: notes } : {}),
    });
    if (error) {
      setVitalsMessage(error.message);
      return;
    }
    setVitalsMessage("Vitals saved on this ticket.");
    setNotes("");
    await queryClient.invalidateQueries({ queryKey: ["paid-ticket-queue"] });
  }

  async function move(status: "in_consultation" | "completed" | "no_show") {
    const { error } = await supabase.rpc("transition_visit_ticket", {
      p_ticket_id: row.ticket_id,
      p_status: status,
    });
    if (error) {
      setVitalsMessage(error.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["paid-ticket-queue"] });
  }

  return (
    <article className="flex flex-wrap items-start justify-between gap-4 px-4 py-4">
      <div className="min-w-0">
        <p className="font-mono text-2xl font-bold tracking-[0.12em] text-primary">{row.public_code}</p>
        <p className="mt-1 text-lg font-medium">{row.patient_name}</p>
        <p className="text-sm text-muted-foreground">{row.department_name || row.tariff_name}</p>
        {row.scheduled_visit_at ? (
          <p className="mt-1 text-sm text-primary" data-testid="queue-visit-time">
            Visit{" "}
            {new Date(row.scheduled_visit_at).toLocaleString("en-KE", {
              timeZone: "Africa/Nairobi",
              weekday: "short",
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
            {row.channel === "walk_in" ? "Walk-in" : "Online"}
          </span>
          {row.dependent ? (
            <span className="rounded-full border border-primary px-2.5 py-0.5 text-xs font-semibold text-primary">
              {RELATIONSHIP_LABEL[row.relationship] ?? row.relationship}
            </span>
          ) : null}
          <span className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground">{row.status.replaceAll("_", " ")}</span>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {row.status === "waiting" ? (
          <Button type="button" variant="gold" data-testid="call-ticket" disabled={calling} onClick={onCall}>
            {calling ? "Calling…" : "Call ticket"}
          </Button>
        ) : null}
        {row.status === "called" ? (
          <Button type="button" variant="outlineNavy" onClick={() => void move("in_consultation")}>
            Start consultation
          </Button>
        ) : null}
        {row.status === "in_consultation" ? (
          <Button type="button" variant="outlineNavy" onClick={() => void move("completed")}>
            Complete visit
          </Button>
        ) : null}
        {row.status === "waiting" || row.status === "called" ? (
          <Button type="button" variant="ghost" onClick={() => void move("no_show")}>
            No-show
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={() => setOpen((current) => !current)}>
          {open ? "Hide vitals" : "Record vitals"}
        </Button>
        <OrderLabTests ticketId={row.ticket_id} ticketCode={row.public_code} />
      </div>
      {open ? (
        <form className="grid w-full gap-3 border-t border-border pt-3 sm:grid-cols-3" onSubmit={(event) => void saveVitals(event)}>
          <Field label="Temperature °C" value={temperature} onChange={setTemperature} />
          <Field label="Pulse" value={pulse} onChange={setPulse} />
          <Field label="SpO2 %" value={spo2} onChange={setSpo2} />
          <Field label="Systolic" value={systolic} onChange={setSystolic} />
          <Field label="Diastolic" value={diastolic} onChange={setDiastolic} />
          <div className="space-y-1 sm:col-span-3">
            <Label>Notes</Label>
            <Input value={notes} onChange={(event) => setNotes(event.target.value)} autoComplete="off" />
          </div>
          <Button type="submit" className="sm:col-span-3">
            Save vitals
          </Button>
          {vitalsMessage ? <p className="text-sm text-muted-foreground sm:col-span-3">{vitalsMessage}</p> : null}
        </form>
      ) : null}
    </article>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Input inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)} autoComplete="off" />
    </div>
  );
}
