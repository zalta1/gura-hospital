import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { PhoneIncoming } from "lucide-react";
import { describeReplyResult } from "@/components/trackb/PhoneSimulator";
import { TRACKB_KEY, errorMessage } from "@/lib/trackb/hooks";
import { pressKeypad } from "@/lib/trackb/queries";
import { PHONE_UI, renderTemplate } from "@/lib/trackb/templates";
import type { TrackbPatient } from "@/lib/trackb/types";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
const ACTIVE: Record<string, string> = {
  "1": "Book a visit",
  "2": "Speak to a nurse",
  "9": "Stop calls",
};

/** Press-1 voice journey (spec §5.5): 1 book · 2 nurse callback · 9 opt out. */
export function KeypadSimulator({
  journeyId,
  patient,
}: {
  journeyId: string;
  patient: TrackbPatient;
}) {
  const [last, setLast] = useState<string | null>(null);
  const ui = PHONE_UI[patient.language];
  const queryClient = useQueryClient();
  const press = useMutation({
    mutationFn: (digit: string) => pressKeypad(journeyId, digit),
    onSuccess: async (r, digit) => {
      setLast(`Pressed ${digit}: ${describeReplyResult(r)}`);
      toast.success(`Keypad ${digit}`, { description: describeReplyResult(r) });
      await queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
    },
    onError: (e) =>
      toast.error("Keypad input failed", { description: errorMessage(e) }),
  });

  return (
    <div className="space-y-4 p-4">
      <div className="rounded-md border border-border bg-surface p-3 text-sm">
        <p className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          <PhoneIncoming className="size-3.5 text-gold" aria-hidden />{" "}
          {ui.incomingCall} · voice script
        </p>
        <p>
          {renderTemplate("voice_press1", patient.language, {
            name: patient.displayName,
          })}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">{ui.pressKey}</p>
      <div className="mx-auto grid max-w-[240px] grid-cols-3 gap-2">
        {KEYS.map((k) => {
          const active = k in ACTIVE;
          return (
            <button
              key={k}
              type="button"
              disabled={press.isPending}
              onClick={() =>
                active
                  ? press.mutate(k)
                  : setLast(
                      `Pressed ${k}: not a menu option — the call repeats the menu.`,
                    )
              }
              aria-label={active ? `${k}: ${ACTIVE[k]}` : `Key ${k}`}
              className={`flex aspect-square flex-col items-center justify-center rounded-full border text-xl font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
                active
                  ? "border-gold bg-gold/15 text-primary hover:bg-gold/30"
                  : "border-border bg-card text-muted-foreground hover:bg-surface"
              }`}
            >
              {k}
              {active ? (
                <span className="text-[9px] font-normal leading-tight">
                  {ACTIVE[k]}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {last ? (
        <p role="status" className="text-center text-xs text-muted-foreground">
          {last}
        </p>
      ) : null}
    </div>
  );
}
