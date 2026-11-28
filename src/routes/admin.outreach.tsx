import {
  Link,
  Outlet,
  createFileRoute,
  useChildMatches,
} from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { JourneyTable } from "@/components/trackb/JourneyTable";
import {
  OutreachKpis,
  OutreachTrend,
} from "@/components/trackb/OutreachOverview";
import { StartDischargePanel } from "@/components/trackb/StartDischargePanel";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Panel,
  SyntheticDataBanner,
  selectClass,
} from "@/components/trackb/ui";
import {
  TRACKB_KEY,
  errorMessage,
  useTrackbLiveRefresh,
  useTrackbReady,
} from "@/lib/trackb/hooks";
import {
  getOutreachDashboard,
  isTrackbDemo,
  listJourneys,
} from "@/lib/trackb/queries";
import type {
  JourneyFilters,
  JourneyStatus,
  JourneyType,
} from "@/lib/trackb/types";
import dashboardConfig from "@/mocks/trackb/dashboard.json";

export const Route = createFileRoute("/admin/outreach")({
  component: OutreachRoute,
});

function OutreachRoute() {
  const hasChild = useChildMatches().length > 0;
  useTrackbLiveRefresh();
  return hasChild ? <Outlet /> : <OutreachDashboardPage />;
}

function OutreachDashboardPage() {
  const { ready } = useTrackbReady();
  const demo = isTrackbDemo();
  const [status, setStatus] = useState<JourneyStatus | "all">("all");
  const [type, setType] = useState<JourneyType | "all">("all");
  const [search, setSearch] = useState("");
  const filters: JourneyFilters = { status, type, search };

  const dashboard = useQuery({
    queryKey: [TRACKB_KEY, "dashboard"],
    queryFn: getOutreachDashboard,
    enabled: ready,
  });
  const journeys = useQuery({
    queryKey: [TRACKB_KEY, "journeys", filters],
    queryFn: () => listJourneys(filters),
    enabled: ready,
    placeholderData: (prev) => prev,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Patient outreach"
        description="Post-discharge and health-camp follow-up journeys. Approved templates send automatically; anything clinical waits for staff."
        actions={
          <>
            <Button asChild variant="outlineNavy" size="pill">
              <Link to="/admin/simulator">
                <Smartphone /> Open simulator
              </Link>
            </Button>
            <StartDischargePanel enabled={ready} />
          </>
        }
      />
      <SyntheticDataBanner demo={demo} />

      {dashboard.error ? (
        <ErrorState message={errorMessage(dashboard.error)} />
      ) : !dashboard.data ? (
        <LoadingState label="Loading outreach KPIs…" />
      ) : (
        <>
          <OutreachKpis
            kpis={dashboard.data.kpis}
            responseTarget={dashboardConfig.responseRateTarget}
          />
          <Panel
            title={`Messages sent vs patient replies · last ${dashboardConfig.trendDays} days`}
          >
            <OutreachTrend trend={dashboard.data.trend} />
          </Panel>
        </>
      )}

      <Panel title="Journeys">
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <div className="w-full sm:w-64">
            <label
              htmlFor="journey-search"
              className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
            >
              Search
            </label>
            <Input
              id="journey-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Patient ref or name"
            />
          </div>
          <div className="w-40">
            <label
              htmlFor="journey-status"
              className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
            >
              Status
            </label>
            <select
              id="journey-status"
              className={selectClass}
              value={status}
              onChange={(e) =>
                setStatus(e.target.value as JourneyStatus | "all")
              }
            >
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="completed">Completed</option>
              <option value="stopped">Stopped</option>
            </select>
          </div>
          <div className="w-48">
            <label
              htmlFor="journey-type"
              className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
            >
              Type
            </label>
            <select
              id="journey-type"
              className={selectClass}
              value={type}
              onChange={(e) => setType(e.target.value as JourneyType | "all")}
            >
              <option value="all">All</option>
              <option value="discharge">Discharge follow-up</option>
              <option value="camp">Health camp follow-up</option>
            </select>
          </div>
        </div>
        {journeys.error ? (
          <ErrorState message={errorMessage(journeys.error)} />
        ) : !journeys.data ? (
          <LoadingState />
        ) : journeys.data.length === 0 ? (
          <EmptyState title="No journeys match">
            {search || status !== "all" || type !== "all"
              ? "Try clearing the filters."
              : "Start a discharge follow-up or launch camp outreach to create one."}
          </EmptyState>
        ) : (
          <JourneyTable rows={journeys.data} />
        )}
      </Panel>
    </div>
  );
}
