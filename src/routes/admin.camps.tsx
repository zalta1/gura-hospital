import {
  Link,
  Outlet,
  createFileRoute,
  useChildMatches,
  useNavigate,
} from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, MapPin, Stethoscope, Users } from "lucide-react";
import { CampForm } from "@/components/trackb/CampForm";
import { Pill } from "@/components/trackb/StatusBadge";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Panel,
  SyntheticDataBanner,
} from "@/components/trackb/ui";
import {
  TRACKB_KEY,
  errorMessage,
  useTrackbLiveRefresh,
  useTrackbReady,
} from "@/lib/trackb/hooks";
import { isTrackbDemo, listCamps } from "@/lib/trackb/queries";

export const Route = createFileRoute("/admin/camps")({
  component: CampsRoute,
});

function CampsRoute() {
  const hasChild = useChildMatches().length > 0;
  useTrackbLiveRefresh();
  return hasChild ? <Outlet /> : <CampsPage />;
}

function campDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function CampsPage() {
  const { ready } = useTrackbReady();
  const navigate = useNavigate();
  const { data, error } = useQuery({
    queryKey: [TRACKB_KEY, "camps"],
    queryFn: listCamps,
    enabled: ready,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Health camps"
        description="Register community health camps, check attendees in, and follow up with those who agreed to be contacted."
      />
      <SyntheticDataBanner demo={isTrackbDemo()} />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Panel title="Camps">
          {error ? (
            <ErrorState message={errorMessage(error)} />
          ) : !data ? (
            <LoadingState />
          ) : data.length === 0 ? (
            <EmptyState title="No camps yet">
              Create the first camp with the form.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {data.map((c) => (
                <li key={c.id}>
                  <Link
                    to="/admin/camps/$campId"
                    params={{ campId: c.id }}
                    className="block px-4 py-4 hover:bg-surface focus-visible:bg-surface focus-visible:outline-none"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-medium text-primary">{c.name}</p>
                      <span className="font-mono text-xs text-muted-foreground">
                        {c.code}
                      </span>
                    </div>
                    <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="size-3" aria-hidden />{" "}
                        {campDate(c.heldOn)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="size-3" aria-hidden /> {c.location}
                      </span>
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Pill tone="navy" icon={Users}>
                        {c.attendeeCount} attendee
                        {c.attendeeCount === 1 ? "" : "s"}
                      </Pill>
                      {c.flaggedCount > 0 ? (
                        <Pill tone="amber" icon={Stethoscope}>
                          {c.flaggedCount} need nurse review
                        </Pill>
                      ) : null}
                      {c.bookedCount > 0 ? (
                        <Pill tone="green">{c.bookedCount} booked</Pill>
                      ) : null}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Create a camp">
          <CampForm
            disabled={!ready}
            onCreated={(camp) =>
              void navigate({
                to: "/admin/camps/$campId",
                params: { campId: camp.id },
              })
            }
          />
        </Panel>
      </div>
    </div>
  );
}
