import { Link, createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Megaphone, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AttendeeTable } from "@/components/trackb/AttendeeTable";
import { CallList } from "@/components/trackb/CallList";
import { CampCheckInForm } from "@/components/trackb/CampCheckInForm";
import { OutreachFunnel } from "@/components/trackb/OutreachFunnel";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Panel,
  SyntheticDataBanner,
} from "@/components/trackb/ui";
import { TRACKB_KEY, errorMessage, useTrackbReady } from "@/lib/trackb/hooks";
import {
  getCamp,
  getCampCallList,
  getCampFunnel,
  isTrackbDemo,
  startCampOutreach,
} from "@/lib/trackb/queries";
import {
  RISK_THRESHOLDS,
  describeThresholds,
  thresholdsApproved,
} from "@/lib/trackb/risk-rules";

export const Route = createFileRoute("/admin/camps/$campId")({
  component: CampDetailPage,
});

function CampDetailPage() {
  const { campId } = Route.useParams();
  const { ready, staffName } = useTrackbReady();
  const queryClient = useQueryClient();

  const camp = useQuery({
    queryKey: [TRACKB_KEY, "camp", campId],
    queryFn: () => getCamp(campId),
    enabled: ready,
  });
  const funnel = useQuery({
    queryKey: [TRACKB_KEY, "camp-funnel", campId],
    queryFn: () => getCampFunnel(campId),
    enabled: ready,
  });
  const calls = useQuery({
    queryKey: [TRACKB_KEY, "camp-calls", campId],
    queryFn: () => getCampCallList(campId),
    enabled: ready,
  });

  const launch = useMutation({
    mutationFn: () => startCampOutreach(campId),
    onSuccess: async (r) => {
      toast.success(
        r.started
          ? `Follow-up started for ${r.started} attendee${r.started === 1 ? "" : "s"}`
          : "No new attendees to contact",
        {
          description: r.skippedNoConsent
            ? `${r.skippedNoConsent} without contact consent will not be contacted.`
            : undefined,
        },
      );
      await queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
    },
    onError: (e) =>
      toast.error("Outreach not started", { description: errorMessage(e) }),
  });

  const back = (
    <Link
      to="/admin/camps"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary"
    >
      <ArrowLeft className="size-4" aria-hidden /> All camps
    </Link>
  );

  if (camp.error)
    return (
      <div className="space-y-4">
        {back}
        <ErrorState message={errorMessage(camp.error)} />
      </div>
    );
  if (!ready || camp.isLoading)
    return (
      <div className="space-y-4">
        {back}
        <LoadingState label="Loading camp…" />
      </div>
    );
  if (!camp.data) {
    return (
      <div className="space-y-4">
        {back}
        <div className="rounded-lg border border-border bg-card shadow-card">
          <EmptyState title="Camp not found" />
        </div>
      </div>
    );
  }

  const { camp: c, attendees } = camp.data;
  const ready2contact = attendees.filter(
    (a) => a.outreachStatus === "not_started",
  ).length;

  return (
    <div className="space-y-6">
      {back}
      <SyntheticDataBanner demo={isTrackbDemo()} />

      <section className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-border bg-card p-5 shadow-card">
        <div>
          <p className="eyebrow">Health camp · {c.code}</p>
          <h2 className="font-display text-2xl text-primary">{c.name}</h2>
          <p className="text-sm text-muted-foreground">
            {c.location} ·{" "}
            {new Date(c.heldOn).toLocaleDateString("en-US", {
              dateStyle: "long",
            })}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button
            variant="gold"
            size="pill"
            disabled={launch.isPending || ready2contact === 0}
            onClick={() => launch.mutate()}
          >
            <Megaphone /> Start follow-up
            {ready2contact ? ` (${ready2contact})` : ""}
          </Button>
          <p className="text-xs text-muted-foreground">
            Only attendees with contact consent are messaged.
          </p>
        </div>
      </section>

      {!thresholdsApproved() ? (
        <div
          role="note"
          className="flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            Screening flags use <strong>placeholder thresholds</strong> (
            {describeThresholds()}) pending clinician sign-off. Flags mean
            “Needs nurse review” — they are not a diagnosis.
          </p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Thresholds approved by {RISK_THRESHOLDS.approvedBy}.
        </p>
      )}

      <Panel title="Follow-up funnel">
        {funnel.error ? (
          <ErrorState message={errorMessage(funnel.error)} />
        ) : funnel.data ? (
          <OutreachFunnel funnel={funnel.data} />
        ) : (
          <LoadingState />
        )}
      </Panel>

      <Tabs defaultValue="attendees">
        <TabsList className="flex-wrap">
          <TabsTrigger value="attendees">
            Attendees ({attendees.length})
          </TabsTrigger>
          <TabsTrigger value="checkin">Check in</TabsTrigger>
          <TabsTrigger value="calls">
            Call list ({calls.data?.length ?? 0})
          </TabsTrigger>
        </TabsList>
        <TabsContent value="attendees">
          <Panel title="Attendees">
            {attendees.length === 0 ? (
              <EmptyState title="No attendees checked in yet">
                Use the Check in tab at the camp desk.
              </EmptyState>
            ) : (
              <AttendeeTable rows={attendees} />
            )}
          </Panel>
        </TabsContent>
        <TabsContent value="checkin">
          <Panel title="Attendee check-in">
            <CampCheckInForm campId={campId} />
          </Panel>
        </TabsContent>
        <TabsContent value="calls">
          <Panel title="Call list · contacted but no reply">
            {calls.error ? (
              <ErrorState message={errorMessage(calls.error)} />
            ) : calls.data ? (
              <CallList entries={calls.data} staffName={staffName} />
            ) : (
              <LoadingState />
            )}
          </Panel>
        </TabsContent>
      </Tabs>
    </div>
  );
}
