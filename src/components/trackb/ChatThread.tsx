import { useEffect, useRef } from "react";
import { AlertOctagon, Bot, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { CHANNEL_ICON } from "@/components/trackb/JourneyTimeline";
import { MessageStatusBadge, Pill } from "@/components/trackb/StatusBadge";
import { formatDateTime } from "@/lib/portal/format";
import type { OutreachMessage } from "@/lib/trackb/types";

const AUTHOR_LABEL: Record<OutreachMessage["author"], string> = {
  template: "Approved template",
  staff: "Staff",
  ai_draft: "AI draft",
  patient: "Patient",
};

/**
 * Inbound/outbound thread with channel and delivery status. Drafts are shown
 * in DraftReviewPanel instead of the thread so nothing looks "sent" early.
 */
export function ChatThread({
  messages,
  variant = "staff",
  emptyLabel = "No messages yet.",
}: {
  messages: OutreachMessage[];
  /** "phone" renders as the patient's handset in the simulator. */
  variant?: "staff" | "phone";
  emptyLabel?: string;
}) {
  const visible = messages.filter(
    (m) => m.status !== "draft" && m.status !== "rejected",
  );
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [visible.length]);

  if (visible.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-sm text-muted-foreground">
        {emptyLabel}
      </p>
    );
  }

  return (
    <div
      className="space-y-3 p-4"
      role="log"
      aria-live="polite"
      aria-label="Message thread"
    >
      {visible.map((m) => {
        // In the staff view outbound is on the right; on the patient's phone, inbound (theirs) is.
        const mine =
          variant === "staff" ? m.direction === "out" : m.direction === "in";
        const Icon = CHANNEL_ICON[m.channel];
        return (
          <div
            key={m.id}
            className={cn("flex", mine ? "justify-end" : "justify-start")}
          >
            <div
              className={cn(
                "max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-sm",
                mine
                  ? "rounded-br-sm bg-primary text-primary-foreground"
                  : "rounded-bl-sm border border-border bg-card",
                m.redFlag && "border-2 border-destructive",
                m.status === "failed" && "opacity-70",
              )}
            >
              <p className="whitespace-pre-wrap break-words">{m.body}</p>
              {variant === "staff" ? (
                <div
                  className={cn(
                    "mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]",
                    mine
                      ? "text-primary-foreground/70"
                      : "text-muted-foreground",
                  )}
                >
                  <span className="inline-flex items-center gap-1">
                    {m.author === "patient" ? (
                      <UserRound className="size-3" aria-hidden />
                    ) : null}
                    {m.author === "ai_draft" ? (
                      <Bot className="size-3" aria-hidden />
                    ) : null}
                    {AUTHOR_LABEL[m.author]}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Icon className="size-3" aria-hidden />{" "}
                    {m.channel.toUpperCase()}
                  </span>
                  <span>{formatDateTime(m.createdAt)}</span>
                  {m.direction === "out" ? (
                    <MessageStatusBadge status={m.status} />
                  ) : null}
                  {m.redFlag ? (
                    <Pill tone="red" icon={AlertOctagon}>
                      Red flag
                    </Pill>
                  ) : null}
                  {m.direction === "in" && m.intent && !m.redFlag ? (
                    <span title="Automated routing label — not a diagnosis">
                      Routed as: {m.intent.replace("_", " ")}
                    </span>
                  ) : null}
                </div>
              ) : (
                <p
                  className={cn(
                    "mt-1 text-[10px]",
                    mine
                      ? "text-primary-foreground/60"
                      : "text-muted-foreground",
                  )}
                >
                  {new Date(m.createdAt).toLocaleTimeString("en-US", {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </p>
              )}
            </div>
          </div>
        );
      })}
      <div ref={endRef} />
    </div>
  );
}
