import { MessageSquare, Phone, Mail } from "lucide-react";
import { StepStatusBadge } from "@/components/trackb/StatusBadge";
import { formatDateTime } from "@/lib/portal/format";
import { TEMPLATES } from "@/lib/trackb/templates";
import type { Channel, JourneyStep } from "@/lib/trackb/types";

export const CHANNEL_ICON: Record<Channel, typeof Phone> = {
  sms: MessageSquare,
  voice: Phone,
  email: Mail,
};

/** Planned, sent, skipped and failed steps with timestamps (spec §5.2). */
export function JourneyTimeline({ steps }: { steps: JourneyStep[] }) {
  if (steps.length === 0)
    return (
      <p className="px-4 py-6 text-sm text-muted-foreground">
        No scheduled steps.
      </p>
    );
  return (
    <ol className="space-y-0 px-4 py-4">
      {steps.map((st, i) => {
        const Icon = CHANNEL_ICON[st.channel];
        const dot =
          st.status === "sent"
            ? "bg-emerald-600"
            : st.status === "failed"
              ? "bg-destructive"
              : st.status === "pending"
                ? "bg-gold"
                : "bg-muted-foreground/40";
        return (
          <li key={st.id} className="relative flex gap-3 pb-5 last:pb-0">
            {i < steps.length - 1 ? (
              <span
                className="absolute left-[5px] top-3 h-full w-px bg-border"
                aria-hidden
              />
            ) : null}
            <span
              className={`relative mt-1.5 size-[11px] shrink-0 rounded-full ring-2 ring-card ${dot}`}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium text-primary">
                  {TEMPLATES[st.template].label}
                </p>
                <StepStatusBadge status={st.status} />
              </div>
              <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                <Icon className="size-3" aria-hidden />
                {st.channel.toUpperCase()} ·{" "}
                {st.sentAt
                  ? `sent ${formatDateTime(st.sentAt)}`
                  : `planned ${formatDateTime(st.dueAt)}`}
              </p>
              {st.note ? (
                <p className="mt-0.5 text-xs italic text-muted-foreground">
                  {st.note}
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
