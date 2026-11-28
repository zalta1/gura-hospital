import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { HeartHandshake } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ConsentBadge } from "@/components/trackb/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/trackb/ui";
import { formatDateTime } from "@/lib/portal/format";
import { TRACKB_KEY, errorMessage } from "@/lib/trackb/hooks";
import {
  listEligibleAppointments,
  startDischargeJourney,
} from "@/lib/trackb/queries";
import {
  TEMPLATES,
  languageLabel,
  renderTemplate,
} from "@/lib/trackb/templates";

/**
 * Primary action on /admin/outreach: start a discharge follow-up from an
 * eligible discharged appointment. Consent is shown before the action and
 * blocks it when missing or withdrawn (spec §5.1).
 */
export function StartDischargePanel({ enabled }: { enabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const { data, error, isLoading } = useQuery({
    queryKey: [TRACKB_KEY, "eligible"],
    queryFn: listEligibleAppointments,
    enabled: enabled && open,
  });

  const start = useMutation({
    mutationFn: startDischargeJourney,
    onSuccess: async (journey) => {
      toast.success("Discharge follow-up started", {
        description: "Day-1 check-in sent via the simulated outbox.",
      });
      await queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
      setOpen(false);
      setSelected(null);
      await navigate({
        to: "/admin/outreach/$journeyId",
        params: { journeyId: journey.id },
      });
    },
    onError: (e) =>
      toast.error("Could not start journey", { description: errorMessage(e) }),
  });

  const choice = data?.find((a) => a.id === selected) ?? null;
  const preview = choice
    ? renderTemplate("discharge_day1", choice.patient.language, {
        name: choice.patient.displayName,
      })
    : null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="gold" size="pill" disabled={!enabled}>
          <HeartHandshake /> Start discharge follow-up
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-display text-primary">
            Start discharge follow-up
          </DialogTitle>
          <DialogDescription>
            Choose a recently discharged patient. Check consent before starting
            — outreach is blocked without it.
          </DialogDescription>
        </DialogHeader>

        {error ? <ErrorState message={errorMessage(error)} /> : null}
        {isLoading ? <LoadingState /> : null}
        {data && data.length === 0 ? (
          <EmptyState title="No recent discharges" />
        ) : null}

        {data && data.length > 0 ? (
          <fieldset className="max-h-72 space-y-2 overflow-y-auto pr-1">
            <legend className="sr-only">Eligible discharges</legend>
            {data.map((a) => {
              const blocked =
                a.patient.consent !== "given" || a.existingJourneyId !== null;
              return (
                <label
                  key={a.id}
                  className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm focus-within:ring-2 focus-within:ring-ring ${
                    selected === a.id
                      ? "border-gold bg-gold/10"
                      : "border-border"
                  } ${blocked ? "cursor-not-allowed opacity-70" : ""}`}
                >
                  <input
                    type="radio"
                    name="eligible-discharge"
                    className="mt-1 accent-[var(--color-gold)]"
                    disabled={blocked}
                    checked={selected === a.id}
                    onChange={() => setSelected(a.id)}
                  />
                  <span className="flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-primary">
                        {a.patient.ref}
                      </span>
                      <span className="text-muted-foreground">
                        {a.patient.displayName}
                      </span>
                      <ConsentBadge consent={a.patient.consent} />
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {a.reason} · discharged {formatDateTime(a.dischargedAt)} ·{" "}
                      {languageLabel(a.patient.language)}
                    </span>
                    {a.existingJourneyId ? (
                      <Link
                        to="/admin/outreach/$journeyId"
                        params={{ journeyId: a.existingJourneyId }}
                        className="mt-1 block text-xs text-gold underline"
                        onClick={() => setOpen(false)}
                      >
                        Journey already exists — open it
                      </Link>
                    ) : null}
                  </span>
                </label>
              );
            })}
          </fieldset>
        ) : null}

        {preview && choice ? (
          <div className="rounded-md border border-border bg-surface p-3 text-sm">
            <p className="mb-1 text-xs uppercase tracking-wider text-muted-foreground">
              First message · {TEMPLATES.discharge_day1.label} ·{" "}
              {languageLabel(choice.patient.language)}
            </p>
            <p>{preview}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              Then: day-3 SMS check-in and day-7 press-1 call. Approved
              templates only.
            </p>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="gold"
            disabled={!selected || start.isPending}
            onClick={() => selected && start.mutate(selected)}
          >
            {start.isPending ? "Starting…" : "Start journey"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
