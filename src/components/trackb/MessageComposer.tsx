import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Lock, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { TRACKB_KEY, errorMessage } from "@/lib/trackb/hooks";
import { sendStaffMessage } from "@/lib/trackb/queries";
import type { Journey, TrackbPatient } from "@/lib/trackb/types";

/** Staff-initiated message. Disabled when consent is absent/withdrawn or the journey is stopped (spec §5.2). */
export function MessageComposer({
  journey,
  patient,
}: {
  journey: Journey;
  patient: TrackbPatient;
}) {
  const [body, setBody] = useState("");
  const id = useId();
  const queryClient = useQueryClient();
  const send = useMutation({
    mutationFn: () => sendStaffMessage(journey.id, body),
    onSuccess: async () => {
      setBody("");
      toast.success("Message sent (simulated)");
      await queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
    },
    onError: (e) =>
      toast.error("Message not sent", { description: errorMessage(e) }),
  });

  const blockedReason =
    patient.consent === "withdrawn"
      ? "Patient withdrew contact consent — sending is blocked."
      : patient.consent === "missing"
        ? "No contact consent on file — sending is blocked."
        : journey.status === "stopped"
          ? "Journey is stopped — sending is blocked."
          : null;

  return (
    <form
      className="space-y-2 border-t border-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blockedReason && body.trim()) send.mutate();
      }}
    >
      <label
        htmlFor={id}
        className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
      >
        Message the patient
      </label>
      <Textarea
        id={id}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        disabled={Boolean(blockedReason)}
        rows={3}
        placeholder={
          blockedReason ??
          "Non-clinical message, e.g. confirming a callback time. Clinical advice must come from a clinician."
        }
        aria-describedby={`${id}-hint`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          id={`${id}-hint`}
          className="flex items-center gap-1 text-xs text-muted-foreground"
        >
          {blockedReason ? (
            <>
              <Lock className="size-3 text-destructive" aria-hidden />{" "}
              {blockedReason}
            </>
          ) : (
            "Sends via the simulated SMS channel."
          )}
        </p>
        <Button
          type="submit"
          size="sm"
          disabled={Boolean(blockedReason) || !body.trim() || send.isPending}
        >
          <Send /> {send.isPending ? "Sending…" : "Send"}
        </Button>
      </div>
    </form>
  );
}
