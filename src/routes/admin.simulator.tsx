import { Link, createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { FastForward, RotateCcw, Siren, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { JOURNEY_TYPE_LABEL } from "@/components/trackb/JourneyTable";
import { JourneyTimeline } from "@/components/trackb/JourneyTimeline";
import { KeypadSimulator } from "@/components/trackb/KeypadSimulator";
import { PhoneSimulator } from "@/components/trackb/PhoneSimulator";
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
  PageHeader,
  Panel,
  SyntheticDataBanner,
  selectClass,
} from "@/components/trackb/ui";
import { formatDateTime } from "@/lib/portal/format";
import {
  TRACKB_KEY,
  errorMessage,
  useTrackbLiveRefresh,
  useTrackbReady,
} from "@/lib/trackb/hooks";
import {
  getJourney,
  isTrackbDemo,
  listJourneys,
  resetDemo,
  runDueSteps,
  sendNextStepNow,
} from "@/lib/trackb/queries";
import { languageLabel } from "@/lib/trackb/templates";

export const Route = createFileRoute("/admin/simulator")({
  component: SimulatorPage,
});

function SimulatorPage() {
  const { ready } = useTrackbReady();
  useTrackbLiveRefresh();
  const queryClient = useQueryClient();
  const demo = isTrackbDemo();
  const [journeyId, setJourneyId] = useState<string>("");

  const journeys = useQuery({
    queryKey: [TRACKB_KEY, "journeys", { status: "all" }],
    queryFn: () => listJourneys({ status: "all" }),
    enabled: ready && demo,
  });

  // Default to the first active journey (the discharge demo patient).
  useEffect(() => {
    if (!journeys.data?.length) return;
    if (journeyId && journeys.data.some((j) => j.id === journeyId)) return;
    const first =
      journeys.data.find((j) => j.status === "active") ?? journeys.data[0];
    if (first) setJourneyId(first.id);
  }, [journeys.data, journeyId]);

  const detail = useQuery({
    queryKey: [TRACKB_KEY, "journey", journeyId],
    queryFn: () => getJourney(journeyId),
    enabled: ready && demo && Boolean(journeyId),
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
  const next = useMutation({
    mutationFn: () => sendNextStepNow(journeyId),
    onSuccess: async () => {
      toast.success("Next scheduled step sent (simulated)");
      await refresh();
    },
    onError: (e) =>
      toast.error("Nothing sent", { description: errorMessage(e) }),
  });
  const tick = useMutation({
    mutationFn: runDueSteps,
    onSuccess: async (n) => {
      toast.success(
        n
          ? `Scheduler sent ${n} due step${n === 1 ? "" : "s"}`
          : "No steps are due right now",
      );
      await refresh();
    },
    onError: (e) =>
      toast.error("Scheduler failed", { description: errorMessage(e) }),
  });
  const reset = useMutation({
    mutationFn: resetDemo,
    onSuccess: async () => {
      setJourneyId("");
      toast.success("Demo data reset");
      await refresh();
    },
  });

  if (!demo) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Patient phone simulator"
          description="Demo-only tool for showing two-way SMS and press-1 voice."
        />
        <ErrorState message="The simulator only runs in local demo mode (VITE_PORTAL_LOCAL_DEMO=true) so no real patient can be contacted." />
      </div>
    );
  }

  const d = detail.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Patient phone simulator"
        description="Play the patient: reply by SMS or press keys on a voice call, then watch the staff side update — alerts, drafts and journey status."
        actions={
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="pill">
                <RotateCcw /> Reset demo data
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Reset Gura Care demo data?</AlertDialogTitle>
                <AlertDialogDescription>
                  Restores the original synthetic patients, journeys, camps and
                  alerts. Anything created during this demo is removed from this
                  browser.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={() => reset.mutate()}>
                  Reset
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        }
      />
      <SyntheticDataBanner demo />

      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full max-w-md">
          <label
            htmlFor="sim-journey"
            className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
          >
            Patient journey
          </label>
          <select
            id="sim-journey"
            className={selectClass}
            value={journeyId}
            onChange={(e) => setJourneyId(e.target.value)}
          >
            {journeys.data?.map((j) => (
              <option key={j.id} value={j.id}>
                {j.patient.ref} · {j.patient.displayName} ·{" "}
                {JOURNEY_TYPE_LABEL[j.type]} · {j.status}
              </option>
            ))}
          </select>
        </div>
        <Button
          variant="outlineNavy"
          size="pill"
          disabled={!journeyId || next.isPending}
          onClick={() => next.mutate()}
        >
          <FastForward /> Send next step now
        </Button>
        <Button
          variant="outlineNavy"
          size="pill"
          disabled={tick.isPending}
          onClick={() => tick.mutate()}
        >
          <Timer /> Run scheduler tick
        </Button>
      </div>

      {journeys.error ? (
        <ErrorState message={errorMessage(journeys.error)} />
      ) : null}
      {!journeys.data || (journeyId && detail.isLoading) ? (
        <LoadingState />
      ) : null}
      {journeys.data && journeys.data.length === 0 ? (
        <EmptyState title="No journeys yet">
          Start a discharge follow-up from the Outreach page.
        </EmptyState>
      ) : null}

      {d ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] 2xl:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <PhoneSimulator
              journeyId={d.journey.id}
              patient={d.patient}
              messages={d.messages}
            />
          </div>

          <Panel title="Voice call · press-1 journey">
            <KeypadSimulator journeyId={d.journey.id} patient={d.patient} />
          </Panel>

          <Panel
            title="Staff view (live)"
            action={
              <Link
                to="/admin/outreach/$journeyId"
                params={{ journeyId: d.journey.id }}
                className="text-xs text-gold hover:underline"
              >
                Open journey →
              </Link>
            }
            className="lg:col-span-2 2xl:col-span-1"
          >
            <div className="space-y-3 border-b border-border p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-primary">
                  {d.patient.ref}
                </span>
                <JourneyStatusBadge status={d.journey.status} />
                <ConsentBadge consent={d.patient.consent} />
                <span className="text-xs text-muted-foreground">
                  {languageLabel(d.patient.language)}
                </span>
              </div>
              {d.journey.endedReason ? (
                <p className="text-xs italic text-muted-foreground">
                  {d.journey.endedReason}
                </p>
              ) : null}
              {d.messages.some((m) => m.status === "draft") ? (
                <p className="text-xs">
                  <span className="font-medium text-primary">
                    Draft waiting for approval
                  </span>{" "}
                  — open the journey to review.
                </p>
              ) : null}
            </div>
            <Tabs defaultValue="alerts" className="p-4">
              <TabsList>
                <TabsTrigger value="alerts">
                  Alerts (
                  {d.alerts.filter((a) => a.status !== "resolved").length})
                </TabsTrigger>
                <TabsTrigger value="timeline">Timeline</TabsTrigger>
              </TabsList>
              <TabsContent value="alerts">
                {d.alerts.length === 0 ? (
                  <p className="py-4 text-sm text-muted-foreground">
                    No alerts for this journey yet. Try “Concern” or “Red flag”.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {[...d.alerts].reverse().map((a) => (
                      <li
                        key={a.id}
                        className={`rounded-md border p-3 text-sm ${a.severity === "emergency" && a.status !== "resolved" ? "border-2 border-destructive bg-destructive/5" : "border-border"}`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {a.severity === "emergency" ? (
                            <Siren
                              className="size-4 text-destructive"
                              aria-hidden
                            />
                          ) : null}
                          <SeverityBadge severity={a.severity} />
                          <AlertStatusBadge status={a.status} />
                          <span className="text-xs text-muted-foreground">
                            {formatDateTime(a.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1">{a.reason}</p>
                      </li>
                    ))}
                    <li>
                      <Link
                        to="/admin/alerts"
                        className="text-xs text-gold underline"
                      >
                        Open alerts inbox →
                      </Link>
                    </li>
                  </ul>
                )}
              </TabsContent>
              <TabsContent value="timeline">
                <JourneyTimeline steps={d.steps} />
              </TabsContent>
            </Tabs>
          </Panel>
        </div>
      ) : null}
    </div>
  );
}
