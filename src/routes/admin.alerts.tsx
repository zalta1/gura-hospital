import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  AlertQueue,
  EmergencyInstruction,
} from "@/components/trackb/AlertQueue";
import {
  ErrorState,
  LoadingState,
  PageHeader,
  SyntheticDataBanner,
} from "@/components/trackb/ui";
import {
  TRACKB_KEY,
  errorMessage,
  useTrackbLiveRefresh,
  useTrackbReady,
} from "@/lib/trackb/hooks";
import { isTrackbDemo, listAlerts } from "@/lib/trackb/queries";

export const Route = createFileRoute("/admin/alerts")({
  component: AlertsInboxPage,
});

function AlertsInboxPage() {
  const { ready, staffName } = useTrackbReady();
  useTrackbLiveRefresh();
  const { data, error } = useQuery({
    queryKey: [TRACKB_KEY, "alerts"],
    queryFn: listAlerts,
    enabled: ready,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alerts inbox"
        description="Flagged patient replies from Gura Care outreach, most urgent first. Acknowledge, assign, note and resolve."
      />
      <EmergencyInstruction />
      <SyntheticDataBanner demo={isTrackbDemo()} />
      {error ? (
        <ErrorState message={errorMessage(error)} />
      ) : !data ? (
        <LoadingState label="Loading alerts…" />
      ) : (
        <AlertQueue alerts={data} staffName={staffName} />
      )}
    </div>
  );
}
