import { Link, createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Ban, Pause, Play, Siren } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { ChatThread } from "@/components/trackb/ChatThread";
import { DraftReviewPanel } from "@/components/trackb/DraftReviewPanel";
import { JOURNEY_TYPE_LABEL } from "@/components/trackb/JourneyTable";
import { JourneyTimeline } from "@/components/trackb/JourneyTimeline";
import { MessageComposer } from "@/components/trackb/MessageComposer";
import {
  AlertStatusBadge,
  ConsentBadge,
  JourneyStatusBadge,
  SeverityBadge,
} from "@/components/trackb/StatusBadge";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Panel,
  SyntheticDataBanner,
} from "@/components/trackb/ui";
import { formatDateTime } from "@/lib/portal/format";
import { TRACKB_KEY, errorMessage, useTrackbReady } from "@/lib/trackb/hooks";
import {
  getJourney,
  isTrackbDemo,
  pauseJourney,
  resumeJourney,
  stopJourney,
} from "@/lib/trackb/queries";
import { languageLabel } from "@/lib/trackb/templates";

export const Route = createFileRoute("/admin/outreach/$journeyId")({
  component: JourneyDetailPage,
});

function JourneyDetailPage() {
  const { journeyId } = Route.useParams();
  const { ready } = useTrackbReady();
  const queryClient = useQueryClient();
  const [stopReason, setStopReason] = useState("");

  const { data, error, isLoading } = useQuery({
    queryKey: [TRACKB_KEY, "journey", journeyId],
    queryFn: () => getJourney(journeyId),
    enabled: ready,
  });

  const action = useMutation({
    mutationFn: (kind: "pause" | "resume" | "stop") =>
      kind === "pause"
        ? pauseJourney(journeyId)
        : kind === "resume"
          ? resumeJourney(journeyId)
          : stopJourney(journeyId, stopReason),
    onSuccess: async (_d, kind) => {
      toast.success(
        kind === "pause"
          ? "Journey paused"
          : kind === "resume"
            ? "Journey resumed"
            : "Journey stopped",
      );
      setStopReason("");
      await queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
    },
    onError: (e) =>
      toast.error("Action failed", { description: errorMessage(e) }),
  });

  const back = (
    <Link
      to="/admin/outreach"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary"
    >
      <ArrowLeft className="size-4" aria-hidden /> All journeys
    </Link>
  );

  if (error)
    return (
      <div className="space-y-4">
        {back}
        <ErrorState message={errorMessage(error)} />
      </div>
    );
  if (isLoading || !ready)
    return (
      <div className="space-y-4">
        {back}
        <LoadingState label="Loading journey…" />
      </div>
    );
  if (!data) {
    return (
      <div className="space-y-4">
        {back}
        <div className="rounded-lg border border-border bg-card shadow-card">
          <EmptyState title="Journey not found">
            It may have been removed, or the demo data was reset.
          </EmptyState>
        </div>
      </div>
    );
  }

  const { journey, patient, steps, messages, alerts, camp } = data;
  const ended = journey.status === "stopped" || journey.status === "completed";
  const openAlerts = alerts.filter((a) => a.status !== "resolved");
  const draftCount = messages.filter((m) => m.status === "draft").length;

  return (
    <div className="space-y-6">
      {back}
      <SyntheticDataBanner demo={isTrackbDemo()} />

      <section className="rounded-lg border border-border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="eyebrow">{JOURNEY_TYPE_LABEL[journey.type]}</p>
            <h2 className="font-display text-2xl text-primary">
              {patient.ref}{" "}
              <span className="font-sans text-base text-muted-foreground">
                · {patient.displayName}
              </span>
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <JourneyStatusBadge status={journey.status} />
              <ConsentBadge consent={patient.consent} />
              <span className="text-muted-foreground">
                Contact language:{" "}
                <strong className="text-primary">
                  {languageLabel(patient.language)}
                </strong>
              </span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Started {formatDateTime(journey.createdAt)}
              {camp ? ` · Camp ${camp.code} (${camp.name})` : ""}
              {journey.lastContactAt
                ? ` · Last contact ${formatDateTime(journey.lastContactAt)}`
                : ""}
            </p>
            {journey.endedReason ? (
              <p className="mt-1 text-sm italic text-muted-foreground">
                {journey.endedReason}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            {journey.status === "active" ? (
              <Button
                variant="outlineNavy"
                size="pill"
                disabled={action.isPending}
                onClick={() => action.mutate("pause")}
              >
                <Pause /> Pause
              </Button>
            ) : null}
            {journey.status === "paused" ? (
              <Button
                variant="outlineNavy"
                size="pill"
                disabled={action.isPending || patient.consent !== "given"}
                title={
                  patient.consent !== "given"
                    ? "Consent required to resume"
                    : undefined
                }
                onClick={() => action.mutate("resume")}
              >
                <Play /> Resume
              </Button>
            ) : null}
            {!ended ? (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    variant="destructive"
                    size="pill"
                    disabled={action.isPending}
                  >
                    <Ban /> Stop journey
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Stop this journey?</AlertDialogTitle>
                    <AlertDialogDescription>
                      All remaining scheduled messages for {patient.ref} will be
                      skipped. This cannot be undone — a new journey would have
                      to be started.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <label htmlFor="stop-reason" className="text-sm font-medium">
                    Reason (recorded on the journey)
                  </label>
                  <Textarea
                    id="stop-reason"
                    value={stopReason}
                    onChange={(e) => setStopReason(e.target.value)}
                    placeholder="e.g. Readmitted, patient asked to stop by phone"
                    rows={2}
                  />
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep running</AlertDialogCancel>
                    <AlertDialogAction
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      onClick={() => action.mutate("stop")}
                    >
                      Stop journey
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : null}
          </div>
        </div>

        {openAlerts.length > 0 ? (
          <div className="mt-4 space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-3">
            {openAlerts.map((a) => (
              <div
                key={a.id}
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                <Siren className="size-4 text-destructive" aria-hidden />
                <SeverityBadge severity={a.severity} />
                <AlertStatusBadge status={a.status} />
                <span className="min-w-0 flex-1">{a.reason}</span>
                <Link
                  to="/admin/alerts"
                  className="text-xs text-gold underline"
                >
                  Open alerts inbox
                </Link>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="space-y-6">
          <Panel title="Journey timeline">
            <JourneyTimeline steps={steps} />
          </Panel>
          <Panel
            title={`Drafts awaiting staff approval${draftCount ? ` (${draftCount})` : ""}`}
          >
            <DraftReviewPanel messages={messages} patient={patient} />
          </Panel>
        </div>
        <Panel title="Conversation">
          <div className="max-h-[560px] overflow-y-auto">
            <ChatThread messages={messages} />
          </div>
          <MessageComposer journey={journey} patient={patient} />
        </Panel>
      </div>
    </div>
  );
}
