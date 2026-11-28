import { useMemo, useState } from "react";
import { PhoneCall } from "lucide-react";
import { AlertCard } from "@/components/trackb/AlertCard";
import { EmptyState } from "@/components/trackb/ui";
import { TRACKB_CONFIG } from "@/lib/trackb/templates";
import type { AlertListItem, AlertSeverity } from "@/lib/trackb/types";

type View = "active" | "resolved" | "all";

/** Always-visible emergency instruction (spec §5.3, integration plan: "911 reminder first"). */
export function EmergencyInstruction() {
  return (
    <div
      role="note"
      className="flex items-start gap-3 rounded-lg border-2 border-destructive bg-destructive/5 px-4 py-3 text-sm"
    >
      <PhoneCall
        className="mt-0.5 size-5 shrink-0 text-destructive"
        aria-hidden
      />
      <p>
        <span className="font-semibold text-destructive">Emergency first.</span>{" "}
        If a patient describes chest pain, trouble breathing, fainting, heavy
        bleeding or any life-threatening symptom, they must call{" "}
        <strong>{TRACKB_CONFIG.emergencyNumber}</strong> or go to the nearest
        emergency department. Gura Care never gives medical advice by message.
      </p>
    </div>
  );
}

export function AlertQueue({
  alerts,
  staffName,
}: {
  alerts: AlertListItem[];
  staffName: string;
}) {
  const [view, setView] = useState<View>("active");
  const [severity, setSeverity] = useState<AlertSeverity | "all">("all");

  const counts = useMemo(
    () => ({
      active: alerts.filter((a) => a.status !== "resolved").length,
      resolved: alerts.filter((a) => a.status === "resolved").length,
      all: alerts.length,
    }),
    [alerts],
  );

  const shown = alerts
    .filter((a) =>
      view === "all"
        ? true
        : view === "active"
          ? a.status !== "resolved"
          : a.status === "resolved",
    )
    .filter((a) => severity === "all" || a.severity === severity);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div
          role="tablist"
          aria-label="Alert status"
          className="inline-flex rounded-md border border-border bg-card p-0.5"
        >
          {(["active", "resolved", "all"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={`rounded px-3 py-1 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                view === v
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-primary"
              }`}
            >
              {v} ({counts[v]})
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Severity
          <select
            value={severity}
            onChange={(e) =>
              setSeverity(e.target.value as AlertSeverity | "all")
            }
            className="h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <option value="all">All</option>
            <option value="emergency">Emergency</option>
            <option value="high">Needs nurse review</option>
            <option value="medium">Callback requested</option>
            <option value="low">Low</option>
          </select>
        </label>
      </div>

      {shown.length === 0 ? (
        <div className="rounded-lg border border-border bg-card shadow-card">
          <EmptyState
            title={view === "active" ? "No open alerts" : "Nothing to show"}
          >
            Flagged patient replies appear here immediately. Try a scripted
            reply in the simulator.
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-3">
          {shown.map((a) => (
            <AlertCard key={a.id} alert={a} staffName={staffName} />
          ))}
        </div>
      )}
    </div>
  );
}
