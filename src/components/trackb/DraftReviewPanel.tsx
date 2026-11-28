import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Bot, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime } from "@/lib/portal/format";
import { TRACKB_KEY, errorMessage } from "@/lib/trackb/hooks";
import { approveDraft, rejectDraft } from "@/lib/trackb/queries";
import type { OutreachMessage, TrackbPatient } from "@/lib/trackb/types";

function DraftCard({
  draft,
  patient,
  prompt,
}: {
  draft: OutreachMessage;
  patient: TrackbPatient;
  prompt: OutreachMessage | null;
}) {
  const [body, setBody] = useState(draft.body);
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
  const approve = useMutation({
    mutationFn: () => approveDraft(draft.id, body),
    onSuccess: async () => {
      toast.success("Draft approved and sent (simulated)");
      await refresh();
    },
    onError: (e) => toast.error("Not sent", { description: errorMessage(e) }),
  });
  const reject = useMutation({
    mutationFn: () => rejectDraft(draft.id),
    onSuccess: async () => {
      toast("Draft rejected — nothing was sent");
      await refresh();
    },
    onError: (e) =>
      toast.error("Could not reject", { description: errorMessage(e) }),
  });
  const blocked = patient.consent !== "given";
  const busy = approve.isPending || reject.isPending;

  return (
    <div className="space-y-2 rounded-md border border-gold/60 bg-gold/5 p-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
        <Bot className="size-3.5" aria-hidden /> Suggested reply ·{" "}
        {formatDateTime(draft.createdAt)}
      </p>
      {draft.draftReason ? (
        <p className="text-xs text-muted-foreground">{draft.draftReason}</p>
      ) : null}
      {prompt ? (
        <blockquote className="border-l-2 border-gold pl-2 text-xs text-muted-foreground">
          Patient wrote: “{prompt.body}”
        </blockquote>
      ) : null}
      <label className="sr-only" htmlFor={`draft-${draft.id}`}>
        Edit draft reply
      </label>
      <Textarea
        id={`draft-${draft.id}`}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={4}
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {blocked ? (
          <p className="mr-auto text-xs text-destructive">
            Consent missing or withdrawn — cannot send.
          </p>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => reject.mutate()}
        >
          <X /> Reject
        </Button>
        <Button
          size="sm"
          variant="gold"
          disabled={busy || blocked || !body.trim()}
          onClick={() => approve.mutate()}
        >
          <Check />{" "}
          {body.trim() === draft.body.trim()
            ? "Approve & send"
            : "Save edits & send"}
        </Button>
      </div>
    </div>
  );
}

/** Free-form / clinically adjacent replies wait here. Nothing is auto-sent (spec §5.2). */
export function DraftReviewPanel({
  messages,
  patient,
}: {
  messages: OutreachMessage[];
  patient: TrackbPatient;
}) {
  const drafts = messages.filter((m) => m.status === "draft");
  if (drafts.length === 0) {
    return (
      <p className="px-4 py-4 text-sm text-muted-foreground">
        No drafts waiting for review.
      </p>
    );
  }
  return (
    <div className="space-y-3 p-4">
      {drafts.map((d) => {
        const prompt =
          [...messages]
            .reverse()
            .find((m) => m.direction === "in" && m.createdAt <= d.createdAt) ??
          null;
        return (
          <DraftCard key={d.id} draft={d} patient={patient} prompt={prompt} />
        );
      })}
    </div>
  );
}
