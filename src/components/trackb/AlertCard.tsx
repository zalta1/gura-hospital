import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertOctagon,
  Check,
  CheckCheck,
  MessageSquareText,
  UserCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertStatusBadge,
  ConsentBadge,
  SeverityBadge,
} from "@/components/trackb/StatusBadge";
import { formatDateTime } from "@/lib/portal/format";
import { TRACKB_KEY, errorMessage } from "@/lib/trackb/hooks";
import {
  acknowledgeAlert,
  addAlertNote,
  assignAlert,
  resolveAlert,
} from "@/lib/trackb/queries";
import { TRACKB_CONFIG, languageLabel } from "@/lib/trackb/templates";
import type { AlertListItem } from "@/lib/trackb/types";

export function alertAge(iso: string) {
  const mins = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / 60_000),
  );
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function AlertCard({
  alert,
  staffName,
}: {
  alert: AlertListItem;
  staffName: string;
}) {
  const [note, setNote] = useState("");
  const [assignee, setAssignee] = useState(alert.assignedTo ?? "");
  const queryClient = useQueryClient();
  const run = (fn: () => Promise<void>, ok: string) => ({
    mutationFn: fn,
    onSuccess: async () => {
      toast.success(ok);
      await queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
    },
    onError: (e: unknown) =>
      toast.error("Action failed", { description: errorMessage(e) }),
  });
  const ack = useMutation(
    run(() => acknowledgeAlert(alert.id, staffName), "Alert acknowledged"),
  );
  const resolve = useMutation(
    run(() => resolveAlert(alert.id, staffName), "Alert resolved"),
  );
  const assign = useMutation(
    run(() => assignAlert(alert.id, assignee), "Assignment saved"),
  );
  const addNote = useMutation({
    ...run(
      () => addAlertNote(alert.id, note, staffName),
      "Internal note added",
    ),
    onSettled: () => setNote(""),
  });

  const emergency = alert.severity === "emergency";
  const resolved = alert.status === "resolved";
  const busy =
    ack.isPending || resolve.isPending || assign.isPending || addNote.isPending;

  return (
    <article
      aria-label={`${alert.severity} alert for ${alert.patient.ref}`}
      className={cn(
        "rounded-lg border bg-card p-5 shadow-card",
        emergency &&
          !resolved &&
          "border-2 border-destructive ring-2 ring-destructive/20",
        alert.severity === "high" && !resolved && "border-amber-500/60",
        resolved && "opacity-75",
      )}
    >
      {emergency && !resolved ? (
        <div className="-mx-5 -mt-5 mb-4 flex items-start gap-2 rounded-t-lg bg-destructive px-5 py-2.5 text-sm text-destructive-foreground">
          <AlertOctagon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-semibold">Possible emergency.</span> Patient
            was told to call {TRACKB_CONFIG.emergencyNumber}. Call the patient
            now; if unreachable, follow the emergency escalation protocol.
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={alert.severity} />
            <AlertStatusBadge status={alert.status} />
            <span
              className="text-xs text-muted-foreground"
              title={formatDateTime(alert.createdAt)}
            >
              {alertAge(alert.createdAt)}
            </span>
          </div>
          <h3 className="mt-2 font-display text-lg text-primary">
            {alert.patient.ref}{" "}
            <span className="font-sans text-sm text-muted-foreground">
              · {alert.patient.displayName}
            </span>
          </h3>
          <p className="mt-1 text-sm">{alert.reason}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Automated routing from keywords — <strong>not a diagnosis</strong>.
            A clinician decides next steps.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1 text-xs text-muted-foreground">
          <ConsentBadge consent={alert.patient.consent} />
          <span>
            {alert.patient.phone} · {languageLabel(alert.patient.language)}
          </span>
        </div>
      </div>

      {alert.sourceMessage ? (
        <blockquote className="mt-3 rounded-md border-l-4 border-gold bg-surface px-3 py-2 text-sm">
          <p className="text-xs text-muted-foreground">
            Source message · {alert.sourceMessage.channel.toUpperCase()} ·{" "}
            {formatDateTime(alert.sourceMessage.createdAt)}
          </p>
          <p className="mt-0.5">“{alert.sourceMessage.body}”</p>
        </blockquote>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {alert.journey ? (
          <Link
            to="/admin/outreach/$journeyId"
            params={{ journeyId: alert.journey.id }}
            className="inline-flex items-center gap-1 text-gold underline-offset-2 hover:underline"
          >
            <MessageSquareText className="size-3" aria-hidden /> Open linked
            journey
          </Link>
        ) : null}
        <span>Assigned: {alert.assignedTo ?? "Unassigned"}</span>
        {alert.acknowledgedAt ? (
          <span>Acknowledged {formatDateTime(alert.acknowledgedAt)}</span>
        ) : null}
        {alert.resolvedAt ? (
          <span>Resolved {formatDateTime(alert.resolvedAt)}</span>
        ) : null}
      </div>

      {alert.notes.length > 0 ? (
        <ul className="mt-3 space-y-1.5 border-t border-border pt-3">
          {alert.notes.map((n, i) => (
            <li key={`${n.at}-${i}`} className="text-sm">
              <span className="text-xs text-muted-foreground">
                {n.by} · {formatDateTime(n.at)}:
              </span>{" "}
              {n.body}
            </li>
          ))}
        </ul>
      ) : null}

      {!resolved ? (
        <div className="mt-4 grid gap-3 border-t border-border pt-4 lg:grid-cols-[1fr_1fr_auto]">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              assign.mutate();
            }}
          >
            <label htmlFor={`assign-${alert.id}`} className="sr-only">
              Assign to
            </label>
            <Input
              id={`assign-${alert.id}`}
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
              placeholder="Assign to (name)"
              className="h-8"
            />
            <Button type="submit" size="sm" variant="outline" disabled={busy}>
              <UserCheck /> Assign
            </Button>
          </form>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (note.trim()) addNote.mutate();
            }}
          >
            <label htmlFor={`note-${alert.id}`} className="sr-only">
              Internal note
            </label>
            <Textarea
              id={`note-${alert.id}`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Internal note (staff only)"
              rows={1}
              className="min-h-8"
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={busy || !note.trim()}
            >
              Add note
            </Button>
          </form>
          <div className="flex gap-2 lg:justify-end">
            {alert.status === "open" ? (
              <Button
                size="sm"
                variant="outlineNavy"
                disabled={busy}
                onClick={() => ack.mutate()}
              >
                <Check /> Acknowledge
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="gold"
              disabled={busy}
              onClick={() => resolve.mutate()}
            >
              <CheckCheck /> Resolve
            </Button>
          </div>
        </div>
      ) : null}
    </article>
  );
}
