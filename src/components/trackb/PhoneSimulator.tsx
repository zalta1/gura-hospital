import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Battery, Send, Signal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChatThread } from "@/components/trackb/ChatThread";
import { TRACKB_KEY, errorMessage } from "@/lib/trackb/hooks";
import { receiveInboundReply } from "@/lib/trackb/queries";
import { severityLabel } from "@/lib/trackb/reply-rules";
import {
  PHONE_UI,
  SCRIPTED_REPLIES,
  TRACKB_CONFIG,
} from "@/lib/trackb/templates";
import type {
  OutreachMessage,
  ReplyResult,
  TrackbPatient,
} from "@/lib/trackb/types";

export function describeReplyResult(r: ReplyResult) {
  const parts: string[] = [];
  if (r.alert) parts.push(`Alert raised: ${severityLabel(r.alert.severity)}`);
  if (r.autoReply) parts.push("approved template auto-sent");
  if (r.draft) parts.push("draft queued for staff approval");
  if (!r.alert && !r.autoReply && !r.draft) parts.push("reply recorded");
  return parts.join(" · ");
}

/** Simulated patient handset (spec §5.5). Nothing leaves the browser. */
export function PhoneSimulator({
  journeyId,
  patient,
  messages,
}: {
  journeyId: string;
  patient: TrackbPatient;
  messages: OutreachMessage[];
}) {
  const [text, setText] = useState("");
  const ui = PHONE_UI[patient.language];
  const queryClient = useQueryClient();
  const reply = useMutation({
    mutationFn: (body: string) => receiveInboundReply(journeyId, body, "sms"),
    onSuccess: async (r) => {
      setText("");
      const fn =
        r.alert?.severity === "emergency"
          ? toast.error
          : r.alert
            ? toast.warning
            : toast.success;
      fn("Patient reply processed", { description: describeReplyResult(r) });
      await queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
    },
    onError: (e) =>
      toast.error("Reply failed", { description: errorMessage(e) }),
  });

  const sms = messages.filter((m) => m.channel === "sms");

  return (
    <div className="mx-auto w-full max-w-[340px]">
      <div className="rounded-[2.25rem] border-[10px] border-primary bg-primary shadow-xl">
        <div className="overflow-hidden rounded-[1.6rem] bg-surface">
          <div className="flex items-center justify-between bg-card px-5 pb-1 pt-2 text-[11px] text-muted-foreground">
            <span>9:41</span>
            <span className="flex items-center gap-1">
              <Signal className="size-3" aria-hidden />{" "}
              <Battery className="size-3.5" aria-hidden />
            </span>
          </div>
          <div className="border-b border-border bg-card px-4 pb-2 text-center">
            <p className="text-sm font-semibold text-primary">
              {TRACKB_CONFIG.hospitalName}
            </p>
            <p className="text-[11px] text-muted-foreground">
              SMS · to {patient.phone}
            </p>
          </div>
          <div className="h-[380px] overflow-y-auto">
            <ChatThread
              messages={sms}
              variant="phone"
              emptyLabel={ui.noMessages}
            />
          </div>
          <form
            className="flex items-center gap-2 border-t border-border bg-card p-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) reply.mutate(text);
            }}
          >
            <label htmlFor="phone-reply" className="sr-only">
              Patient reply
            </label>
            <input
              id="phone-reply"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={ui.replyPlaceholder}
              className="h-9 flex-1 rounded-full border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button
              type="submit"
              size="icon"
              className="rounded-full"
              disabled={!text.trim() || reply.isPending}
              aria-label={ui.send}
            >
              <Send />
            </Button>
          </form>
        </div>
      </div>
      <div className="mt-4">
        <p className="mb-2 text-xs uppercase tracking-wider text-muted-foreground">
          Scripted replies
        </p>
        <div className="flex flex-wrap gap-2">
          {SCRIPTED_REPLIES[patient.language].map((s) => (
            <Button
              key={s.label}
              type="button"
              size="sm"
              variant={
                s.label === "Red flag" ||
                s.label === "Dharura" ||
                s.label === "Emergencia"
                  ? "destructive"
                  : "outline"
              }
              disabled={reply.isPending}
              onClick={() => reply.mutate(s.body)}
              title={s.body}
            >
              {s.label}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
