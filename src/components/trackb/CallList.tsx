import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarCheck, PhoneMissed, PhoneOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RiskFlagList } from "@/components/trackb/RiskFlagBadge";
import { OutreachStatusBadge } from "@/components/trackb/StatusBadge";
import { EmptyState } from "@/components/trackb/ui";
import { formatDateTime } from "@/lib/portal/format";
import { TRACKB_KEY, errorMessage } from "@/lib/trackb/hooks";
import { recordCallOutcome } from "@/lib/trackb/queries";
import { languageLabel } from "@/lib/trackb/templates";
import type { CallListEntry } from "@/lib/trackb/types";

type Outcome = "no_answer" | "booked" | "declined";

/**
 * Non-responders to phone, flagged attendees first. Card layout so it stays
 * usable on a tablet at the camp desk (spec §6).
 */
export function CallList({
  entries,
  staffName,
}: {
  entries: CallListEntry[];
  staffName: string;
}) {
  const queryClient = useQueryClient();
  const log = useMutation({
    mutationFn: (v: { attendeeId: string; outcome: Outcome }) =>
      recordCallOutcome(v.attendeeId, v.outcome, staffName),
    onSuccess: async (_d, v) => {
      toast.success(
        v.outcome === "booked"
          ? "Visit booked"
          : v.outcome === "declined"
            ? "Marked as declined"
            : "No answer logged",
      );
      await queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
    },
    onError: (e) => toast.error("Not saved", { description: errorMessage(e) }),
  });

  if (entries.length === 0) {
    return (
      <EmptyState title="Nobody to call">
        Every contacted attendee has replied or booked.
      </EmptyState>
    );
  }

  return (
    <ul className="divide-y divide-border">
      {entries.map((e) => (
        <li
          key={e.attendeeId}
          className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-primary">{e.patient.ref}</span>
              <span className="text-sm text-muted-foreground">
                {e.patient.displayName}
              </span>
              <OutreachStatusBadge status={e.outreachStatus} />
            </div>
            <p className="text-sm">
              <a
                href={`tel:${e.patient.phone.replace(/\s/g, "")}`}
                className="text-primary underline-offset-2 hover:underline"
              >
                {e.patient.phone}
              </a>{" "}
              <span className="text-xs text-muted-foreground">
                · {languageLabel(e.patient.language)} · {e.attempts} attempt
                {e.attempts === 1 ? "" : "s"} · last{" "}
                {e.lastContactAt ? formatDateTime(e.lastContactAt) : "—"}
              </span>
            </p>
            <RiskFlagList flags={e.riskFlags} />
            {e.journeyId ? (
              <Link
                to="/admin/outreach/$journeyId"
                params={{ journeyId: e.journeyId }}
                className="block text-xs text-gold underline-offset-2 hover:underline"
              >
                Open journey
              </Link>
            ) : null}
          </div>
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label={`Log call outcome for ${e.patient.ref}`}
          >
            <Button
              size="sm"
              variant="outline"
              disabled={log.isPending}
              onClick={() =>
                log.mutate({ attendeeId: e.attendeeId, outcome: "no_answer" })
              }
            >
              <PhoneMissed /> No answer
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={log.isPending}
              onClick={() =>
                log.mutate({ attendeeId: e.attendeeId, outcome: "declined" })
              }
            >
              <PhoneOff /> Declined
            </Button>
            <Button
              size="sm"
              variant="gold"
              disabled={log.isPending}
              onClick={() =>
                log.mutate({ attendeeId: e.attendeeId, outcome: "booked" })
              }
            >
              <CalendarCheck /> Booked
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
