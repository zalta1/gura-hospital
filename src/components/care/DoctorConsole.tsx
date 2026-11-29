import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCheck,
  ClipboardCheck,
  Loader2,
  Pencil,
  RefreshCw,
  Send,
  Siren,
  UserRoundSearch,
  MessageSquareHeart,
  Users,
  BellRing,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  acknowledgeAlert,
  approveDraft,
  getClinicianBrief,
  getDoctorAlerts,
  getDoctorPatient,
  getDoctorPatients,
  rejectDraft,
  requestAiDraft,
  resolveAlert,
  sendDoctorMessage,
} from "@/lib/care/api";
import type { CareAlert, CareMessage, ClinicianBrief, DoctorPatientRow, Severity } from "@/lib/care/types";
import { errorText, initials, parseTs, safetyFlagLabel, splitBold, timeLabel } from "@/lib/care/format";

const sevRank = (s: Severity | null | undefined) => (s === "high" ? 2 : s === "medium" ? 1 : 0);

function SeverityBadge({ severity, count }: { severity: Severity; count?: number }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide",
        severity === "high" ? "bg-destructive text-destructive-foreground" : "bg-amber-400 text-amber-950",
      )}
    >
      <AlertTriangle className="size-3" />
      {severity}
      {count && count > 1 ? ` ·${count}` : ""}
    </span>
  );
}

export function sortPatientRows(rows: DoctorPatientRow[]): DoctorPatientRow[] {
  return [...rows].sort(
    (a, b) =>
      sevRank(b.max_severity) - sevRank(a.max_severity) ||
      b.open_alerts - a.open_alerts ||
      b.unread - a.unread ||
      (parseTs(b.last_message_at)?.getTime() ?? 0) - (parseTs(a.last_message_at)?.getTime() ?? 0),
  );
}

function PatientList({
  rows,
  selected,
  onSelect,
}: {
  rows: DoctorPatientRow[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((p) => {
        const active = String(p.patient_id) === selected;
        return (
          <li key={p.patient_id}>
            <button
              type="button"
              onClick={() => onSelect(String(p.patient_id))}
              className={cn(
                "flex w-full items-start gap-3 px-3 py-3 text-left transition hover:bg-primary/5",
                active && "bg-primary/10",
                p.max_severity === "high" && !active && "bg-destructive/5",
              )}
            >
              <div className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                {initials(p.name)}
                {p.unread > 0 ? (
                  <span className="absolute -right-1 -top-1 flex min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-bold text-gold-foreground">
                    {p.unread}
                  </span>
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className={cn("flex min-w-0 items-center gap-1 text-sm", p.unread > 0 ? "font-bold" : "font-medium")}>
                    {p.chat_safety_flag ? (
                      <span
                        className="size-2 shrink-0 rounded-full bg-destructive ring-2 ring-destructive/25"
                        title="Emergency words in patient chat"
                        aria-label="Emergency words in patient chat"
                      />
                    ) : null}
                    <span className="truncate">{p.name}</span>
                  </p>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{timeLabel(p.last_message_at)}</span>
                </div>
                <p className="font-mono text-[10px] text-muted-foreground">{p.mrn}</p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{p.last_message ?? p.visit_reason}</p>
                {p.max_severity && p.open_alerts > 0 ? (
                  <div className="mt-1">
                    <SeverityBadge severity={p.max_severity} count={p.open_alerts} />
                  </div>
                ) : null}
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function DraftCard({ m }: { m: CareMessage }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(m.body);
  const refresh = () => qc.invalidateQueries({ queryKey: ["care", "doctor"] });

  const approve = useMutation({
    mutationFn: (edited?: string) => approveDraft(m.id, edited),
    onSuccess: async () => {
      setEditing(false);
      toast.success("Draft approved and sent to patient");
      await refresh();
    },
    onError: (e) => toast.error("Approve failed", { description: errorText(e) }),
  });
  const reject = useMutation({
    mutationFn: () => rejectDraft(m.id),
    onSuccess: async () => {
      toast("Draft rejected");
      await refresh();
    },
    onError: (e) => toast.error("Reject failed", { description: errorText(e) }),
  });
  const busy = approve.isPending || reject.isPending;

  return (
    <div className="ml-auto w-full max-w-[80%] rounded-2xl rounded-br-sm border-2 border-dashed border-gold bg-gold/10 p-3">
      <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-gold-foreground">
        <Bot className="size-3.5" /> AI draft — not sent · {timeLabel(m.created_at)}
      </p>
      {editing ? (
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} className="bg-white text-sm" />
      ) : (
        <p className="whitespace-pre-wrap text-sm">{m.body}</p>
      )}
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        {editing ? (
          <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
                setEditing(false);
                setBody(m.body);
              }}>
              Cancel
            </Button>
            <Button size="sm" disabled={busy || !body.trim()} onClick={() => approve.mutate(body.trim())}>
              <Check /> Approve edited
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => reject.mutate()}>
              <X /> Reject
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(true)}>
              <Pencil /> Edit
            </Button>
            <Button size="sm" disabled={busy} onClick={() => approve.mutate(undefined)}>
              <Check /> Approve & send
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function ConsoleMessage({ m }: { m: CareMessage }) {
  if (m.kind === "ai_draft" && m.status === "draft") return <DraftCard m={m} />;
  if (m.status === "rejected") {
    return (
      <div className="ml-auto max-w-[80%] rounded-2xl border border-dashed border-border px-3 py-2 text-xs text-muted-foreground line-through opacity-70">
        {m.body}
      </div>
    );
  }
  if (m.sender === "system") {
    return (
      <div className="flex justify-center">
        <span className="rounded-full bg-muted px-3 py-1 text-[11px] text-muted-foreground">{m.body}</span>
      </div>
    );
  }
  const fromDoctor = m.sender === "doctor";
  const flagged = m.sender === "patient" && Array.isArray(m.safety_flags) && m.safety_flags.length > 0;
  if (m.kind === "wellness") {
    return (
      <div className="max-w-[85%] rounded-2xl rounded-bl-sm border-2 border-gold bg-gold/15 px-3 py-2 shadow-sm">
        <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-gold-foreground">
          <ClipboardCheck className="size-3.5" /> Wellness check summary
        </p>
        <p className="whitespace-pre-wrap text-sm">{m.body}</p>
        <p className="mt-1 text-right text-[10px] text-muted-foreground">{timeLabel(m.created_at)}</p>
      </div>
    );
  }
  return (
    <div className={cn("flex", fromDoctor ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[75%] rounded-2xl px-3 py-2 text-sm shadow-sm",
          fromDoctor ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm border border-border bg-card",
          flagged && "ring-2 ring-destructive/60",
        )}
      >
        {flagged ? (
          <p className="mb-1 inline-flex items-center gap-1 rounded-md bg-destructive px-2 py-0.5 text-[11px] font-semibold text-destructive-foreground">
            <Siren className="size-3.5" /> Emergency words: {m.safety_flags!.map(safetyFlagLabel).join(", ")}
          </p>
        ) : null}
        <p className="whitespace-pre-wrap break-words">{m.body}</p>
        <p
          className={cn(
            "mt-1 flex items-center justify-end gap-1 text-[10px]",
            fromDoctor ? "text-primary-foreground/70" : "text-muted-foreground",
          )}
        >
          {m.kind === "ai_draft" ? (
            <span className="inline-flex items-center gap-0.5">
              <Bot className="size-3" /> AI-assisted, approved ·
            </span>
          ) : null}
          {timeLabel(m.created_at)}
          {fromDoctor ? <CheckCheck className="size-3" /> : null}
        </p>
      </div>
    </div>
  );
}

function BriefText({ text }: { text: string }) {
  return (
    <div className="space-y-0.5 text-xs leading-relaxed">
      {text.split(/\r?\n/).map((line, i) =>
        line.trim() === "" ? (
          <div key={i} className="h-1.5" />
        ) : (
          <p key={i} className="whitespace-pre-wrap break-words">
            {splitBold(line).map((seg, j) =>
              seg.bold ? <strong key={j}>{seg.text}</strong> : <span key={j}>{seg.text}</span>,
            )}
          </p>
        ),
      )}
    </div>
  );
}

function BriefCard({
  providerId,
  patientId,
  patientName,
  ready,
}: {
  providerId: string;
  patientId: string;
  patientName?: string | undefined;
  ready: boolean;
}) {
  // Fetched once per patient selection; refreshed only via the button (not polled).
  const brief = useQuery<ClinicianBrief>({
    queryKey: ["care", "doctor", providerId, "brief", patientId],
    queryFn: () => getClinicianBrief(patientId),
    enabled: ready && !!patientId,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const b = brief.data;
  const namesakes = b?.namesakes ?? b?.namesake_patients?.length ?? 0;
  const live = b?.mode === "live";
  return (
    <div className="rounded-lg border border-border bg-card p-4 text-sm shadow-card">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-display text-base text-primary">
          <Bot className="size-4 text-gold" /> Clinician brief
        </p>
        <span className="flex items-center gap-1.5">
          {b ? (
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide",
                live ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
              )}
              title={live ? "Generated with AI; verify before acting" : "Generated by deterministic rules"}
            >
              {live ? "AI" : "rules"}
            </span>
          ) : null}
          <button
            type="button"
            aria-label="Refresh clinician brief"
            title="Refresh"
            disabled={brief.isFetching}
            onClick={() => brief.refetch()}
            className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-50"
          >
            <RefreshCw className={cn("size-3.5", brief.isFetching && "animate-spin")} />
          </button>
        </span>
      </div>
      {namesakes > 0 ? (
        <div className="mb-2 rounded-md border-2 border-amber-400 bg-amber-50 p-2 text-xs text-amber-950">
          <p className="flex items-start gap-1.5 font-semibold">
            <UserRoundSearch className="mt-0.5 size-3.5 shrink-0" />
            <span>
              Same-name warning: {namesakes} other patient{namesakes === 1 ? "" : "s"} named{" "}
              {patientName ?? "this patient"} — confirm MRN/DOB
            </span>
          </p>
          {b?.namesake_patients && b.namesake_patients.length > 0 ? (
            <ul className="mt-1.5 space-y-1">
              {b.namesake_patients.map((n) => (
                <li key={n.patient_id} className="rounded bg-white/70 px-2 py-1">
                  <span className="font-medium">{n.name}</span> · <span className="font-mono">{n.mrn}</span>
                  {n.ward ? ` · ${n.ward}` : ""}
                  {n.doctor_name ? ` · ${n.doctor_name}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {brief.isLoading ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" /> Preparing brief…
        </p>
      ) : brief.error ? (
        <p className="text-xs text-muted-foreground">Brief unavailable: {errorText(brief.error)}</p>
      ) : b?.brief ? (
        <BriefText text={b.brief} />
      ) : (
        <p className="text-xs text-muted-foreground">No brief yet.</p>
      )}
      <p className="mt-2 text-[10px] text-muted-foreground">
        For the care team only. Not a diagnosis.
        {b?.generated_at ? ` · ${timeLabel(b.generated_at)}` : ""}
      </p>
    </div>
  );
}

function AlertCard({ a, onOpen, active }: { a: CareAlert; onOpen?: () => void; active?: boolean }) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["care", "doctor"] });
  const ack = useMutation({
    mutationFn: () => acknowledgeAlert(a.id),
    onSuccess: refresh,
    onError: (e) => toast.error("Acknowledge failed", { description: errorText(e) }),
  });
  const resolve = useMutation({
    mutationFn: () => resolveAlert(a.id),
    onSuccess: async () => {
      toast.success(`Alert for ${a.patient_name} resolved`);
      await refresh();
    },
    onError: (e) => toast.error("Resolve failed", { description: errorText(e) }),
  });
  const busy = ack.isPending || resolve.isPending;
  return (
    <div
      className={cn(
        "rounded-lg border p-3 text-sm",
        a.severity === "high" ? "border-destructive/40 bg-destructive/5" : "border-amber-400/60 bg-amber-50",
        active && "ring-2 ring-primary/40",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="truncate text-left font-semibold hover:underline" onClick={onOpen}>
          {a.patient_name}
        </button>
        <SeverityBadge severity={a.severity} />
      </div>
      <p className="text-[10px] text-muted-foreground">
        {timeLabel(a.created_at)} · {a.status}
      </p>
      <ul className="mt-1.5 space-y-0.5 text-xs">
        {a.reasons.map((r) => (
          <li key={r.code} className="flex items-center gap-1.5">
            <span
              className={cn("size-1.5 shrink-0 rounded-full", r.severity === "high" ? "bg-destructive" : "bg-amber-500")}
            />
            {r.label}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex gap-2">
        {a.status === "open" ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => ack.mutate()}>
            Acknowledge
          </Button>
        ) : null}
        {a.status !== "resolved" ? (
          <Button size="sm" disabled={busy} onClick={() => resolve.mutate()}>
            Resolve
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function DoctorConsole({ providerId, ready }: { providerId: string; ready: boolean }) {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [text, setText] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const patients = useQuery({
    queryKey: ["care", "doctor", providerId, "patients"],
    queryFn: getDoctorPatients,
    enabled: ready,
    refetchInterval: 3000,
  });
  const alerts = useQuery({
    queryKey: ["care", "doctor", providerId, "alerts"],
    queryFn: () => getDoctorAlerts("open"),
    enabled: ready,
    refetchInterval: 3000,
  });
  const rows = useMemo(() => sortPatientRows(patients.data ?? []), [patients.data]);

  useEffect(() => {
    if (!selected && rows[0]) setSelected(String(rows[0].patient_id));
  }, [rows, selected]);

  const detail = useQuery({
    queryKey: ["care", "doctor", providerId, "patient", selected],
    queryFn: () => getDoctorPatient(selected!),
    enabled: ready && !!selected,
    refetchInterval: 3000,
  });

  const messages = detail.data?.messages ?? [];
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages.length, selected]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["care", "doctor"] });
  const send = useMutation({
    mutationFn: (body: string) => sendDoctorMessage(selected!, body),
    onSuccess: async () => {
      setText("");
      await refresh();
    },
    onError: (e) => toast.error("Message not sent", { description: errorText(e) }),
  });
  const draft = useMutation({
    mutationFn: () => requestAiDraft(selected!),
    onSuccess: async () => {
      toast("AI draft ready — review before sending");
      await refresh();
    },
    onError: (e) => toast.error("Could not draft reply", { description: errorText(e) }),
  });

  const selectedRow = rows.find((r) => String(r.patient_id) === selected);
  const d = detail.data;
  const patientAlerts = (d?.alerts ?? []).filter((a) => a.status !== "resolved");
  const otherOpen = (alerts.data ?? []).filter((a) => String(a.patient_id) !== selected);
  const sortedAlerts = (list: CareAlert[]) => [...list].sort((a, b) => sevRank(b.severity) - sevRank(a.severity));
  const firstError = patients.error ?? alerts.error ?? detail.error;

  const totalOpen = (alerts.data ?? []).length;
  const totalUnread = rows.reduce((n, r) => n + (r.unread ?? 0), 0);
  const latestCheck = d?.wellness_checks?.length ? d.wellness_checks[d.wellness_checks.length - 1] : undefined;
  const followStatus: { label: string; tone: "destructive" | "secondary" | "default" } =
    patientAlerts.some((a) => a.severity === "high")
      ? { label: "Needs attention now", tone: "destructive" }
      : patientAlerts.length > 0
        ? { label: "Open alert — review", tone: "default" }
        : latestCheck
          ? { label: "In follow-up · stable", tone: "secondary" }
          : { label: "Awaiting wellness check", tone: "secondary" };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl text-primary">Patient follow-ups</h2>
          <p className="text-sm text-muted-foreground">
            Text your patients, review their wellness checks and act on red-flag alerts in one place.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-3 text-center">
          {[
            { label: "My patients", value: rows.length, icon: Users },
            { label: "Open alerts", value: totalOpen, icon: BellRing },
            { label: "Unread replies", value: totalUnread, icon: MessageSquareHeart },
          ].map((k) => (
            <div key={k.label} className="rounded-lg border border-border bg-card px-4 py-2 shadow-card">
              <p className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                <k.icon className="size-3 text-gold" /> {k.label}
              </p>
              <p className="font-display text-xl text-primary">{k.value}</p>
            </div>
          ))}
        </div>
      </div>
    <div className="grid h-[calc(100vh-17rem)] min-h-[560px] grid-cols-[270px_1fr_320px] gap-4">
      {/* left: patients */}
      <aside className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-card">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <p className="font-display text-base text-primary">My patients</p>
          <span className="text-xs text-muted-foreground">{rows.length}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {patients.isLoading ? (
            <p className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> Loading…
            </p>
          ) : (
            <PatientList rows={rows} selected={selected} onSelect={setSelected} />
          )}
        </div>
      </aside>

      {/* centre: conversation */}
      <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-card">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-display text-lg text-primary">{d?.patient.name ?? selectedRow?.name ?? "Select a patient"}</p>
            <p className="truncate text-xs text-muted-foreground">
              {d?.patient.mrn ?? selectedRow?.mrn} {d?.assignment?.ward ? `· ${d.assignment.ward}` : ""}
              {d?.assignment?.visit_reason ? ` · ${d.assignment.visit_reason}` : ""}
            </p>
          </div>
          {selected ? (
            <div className="flex items-center gap-2">
              <Badge variant={followStatus.tone}>{followStatus.label}</Badge>
              {selectedRow?.max_severity && selectedRow.open_alerts > 0 ? (
                <SeverityBadge severity={selectedRow.max_severity} count={selectedRow.open_alerts} />
              ) : null}
            </div>
          ) : null}
        </div>
        <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-surface px-4 py-4">
          {firstError ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              {errorText(firstError)}
            </div>
          ) : null}
          {detail.isLoading ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> Loading conversation…
            </p>
          ) : messages.length === 0 && selected ? (
            <p className="pt-10 text-center text-sm text-muted-foreground">No messages yet.</p>
          ) : (
            messages.map((m) => <ConsoleMessage key={m.id} m={m} />)
          )}
        </div>
        <form
          className="flex items-end gap-2 border-t border-border bg-card p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const body = text.trim();
            if (body && selected) send.mutate(body);
          }}
        >
          <Button
            type="button"
            variant="outlineNavy"
            disabled={!selected || draft.isPending}
            onClick={() => draft.mutate()}
            title="Generate a draft reply; you must approve it before the patient sees it"
          >
            {draft.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />} Draft with AI
          </Button>
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                const body = text.trim();
                if (body && selected) send.mutate(body);
              }
            }}
            rows={1}
            placeholder={selected ? "Type a reply to the patient…" : "Select a patient"}
            disabled={!selected}
            className="min-h-9 flex-1 resize-none bg-background"
          />
          <Button type="submit" disabled={!selected || !text.trim() || send.isPending}>
            <Send /> Send
          </Button>
        </form>
      </section>

      {/* right: alerts + patient info */}
      <aside className="min-h-0 space-y-4 overflow-y-auto pr-1">
        <div className="rounded-lg border border-border bg-card p-4 shadow-card">
          <p className="mb-2 flex items-center gap-1.5 font-display text-base text-primary">
            <ShieldAlert className="size-4 text-destructive" /> Red-flag alerts
          </p>
          {patientAlerts.length === 0 && otherOpen.length === 0 ? (
            <p className="text-xs text-muted-foreground">No open alerts.</p>
          ) : null}
          <div className="space-y-2">
            {sortedAlerts(patientAlerts).map((a) => (
              <AlertCard key={a.id} a={a} active />
            ))}
            {sortedAlerts(otherOpen).map((a) => (
              <AlertCard key={a.id} a={a} onOpen={() => setSelected(String(a.patient_id))} />
            ))}
          </div>
          <p className="mt-2 text-[10px] text-muted-foreground">
            Alerts come only from wellness-check answers and are visible to the care team only. Not a diagnosis.
          </p>
        </div>
        {selected ? <WellnessResults check={latestCheck} count={d?.wellness_checks?.length ?? 0} /> : null}
        {selected ? (
          <BriefCard
            key={selected}
            providerId={providerId}
            patientId={selected}
            patientName={d?.patient.name ?? selectedRow?.name}
            ready={ready}
          />
        ) : null}
        {d ? (
          <div className="rounded-lg border border-border bg-card p-4 text-sm shadow-card">
            <p className="mb-2 font-display text-base text-primary">Patient</p>
            <dl className="space-y-1.5 text-xs">
              <Info label="Name" value={d.patient.name} />
              <Info label="MRN" value={d.patient.mrn} mono />
              {d.patient.phone ? <Info label="Phone" value={String(d.patient.phone)} /> : null}
              <Info label="Visit reason" value={d.assignment?.visit_reason} />
              <Info label="Ward" value={d.assignment?.ward} />
              {d.assignment?.visit_date ? (
                <Info label="Visit date" value={parseTs(d.assignment.visit_date)?.toLocaleDateString() ?? d.assignment.visit_date} />
              ) : null}
              <Info label="Wellness checks" value={String(d.wellness_checks?.length ?? 0)} />
            </dl>
          </div>
        ) : null}
      </aside>
    </div>
    </div>
  );
}

function WellnessResults({ check, count }: { check?: undefined | { answers: Record<string, unknown>; red_flags?: { code: string; label: string; severity: string }[]; created_at: string }; count: number }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4 text-sm shadow-card">
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-1.5 font-display text-base text-primary">
          <ClipboardCheck className="size-4 text-gold" /> Wellness check results
        </p>
        <span className="text-[10px] text-muted-foreground">{count} total</span>
      </div>
      {!check ? (
        <p className="text-xs text-muted-foreground">No wellness check completed yet.</p>
      ) : (
        <>
          <p className="mb-1.5 text-[10px] text-muted-foreground">Latest · {timeLabel(check.created_at)}</p>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            {Object.entries(check.answers).map(([k, v]) => (
              <div key={k} className={k === "notes" ? "col-span-2" : ""}>
                <dt className="capitalize text-muted-foreground">{k.replaceAll("_", " ")}</dt>
                <dd className="break-words font-medium">{String(v)}</dd>
              </div>
            ))}
          </dl>
          {(check.red_flags ?? []).length > 0 ? (
            <ul className="mt-2 space-y-0.5 text-xs text-destructive">
              {(check.red_flags ?? []).map((f) => (
                <li key={f.code}>⚑ {f.label}</li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}

function Info({ label, value, mono }: { label: string; value?: string | null | undefined; mono?: boolean }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("text-foreground", mono && "font-mono")}>{value || "—"}</dd>
    </div>
  );
}
