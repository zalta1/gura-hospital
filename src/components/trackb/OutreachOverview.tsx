import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  MessageSquareReply,
  Route as RouteIcon,
  Send,
  TrendingUp,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { OutreachDashboard } from "@/lib/trackb/types";

function KpiCard({
  label,
  value,
  icon: Icon,
  hint,
  urgent,
  to,
}: {
  label: string;
  value: string;
  icon: LucideIcon;
  hint?: string;
  urgent?: boolean;
  to?: string;
}) {
  const body = (
    <div
      className={`h-full rounded-lg border bg-card p-5 shadow-card ${
        urgent ? "border-destructive/60 ring-2 ring-gold/50" : "border-border"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs uppercase tracking-wider text-muted-foreground">
            {label}
          </p>
          <p
            className={`mt-2 font-display text-3xl ${urgent ? "text-destructive" : "text-primary"}`}
          >
            {value}
          </p>
          {hint ? (
            <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
          ) : null}
        </div>
        <div
          className={`rounded-md p-2 ${urgent ? "bg-destructive/10 text-destructive" : "bg-surface text-gold"}`}
        >
          <Icon className="size-5" aria-hidden />
        </div>
      </div>
    </div>
  );
  if (!to) return body;
  return (
    <Link
      to={to}
      className="block rounded-lg transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {body}
    </Link>
  );
}

export function OutreachKpis({
  kpis,
  responseTarget,
}: {
  kpis: OutreachDashboard["kpis"];
  responseTarget: number;
}) {
  const rate = Math.round(kpis.responseRate * 100);
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <KpiCard
        label="Active journeys"
        value={String(kpis.activeJourneys)}
        icon={RouteIcon}
      />
      <KpiCard
        label="Messages sent"
        value={String(kpis.messagesSent)}
        icon={Send}
        hint="Simulated outbox"
      />
      <KpiCard
        label="Patient replies"
        value={String(kpis.patientReplies)}
        icon={MessageSquareReply}
      />
      <KpiCard
        label="Response rate"
        value={`${rate}%`}
        icon={TrendingUp}
        hint={`Target ${Math.round(responseTarget * 100)}% · journeys with a reply`}
      />
      <KpiCard
        label="Open alerts"
        value={String(kpis.openAlerts)}
        icon={AlertTriangle}
        urgent={kpis.openAlerts > 0}
        to="/admin/alerts"
      />
    </div>
  );
}

/* Series colours: validated categorical slots 1–2 (blue, orange), light + dark steps. */
const trendConfig = {
  sent: {
    label: "Messages sent",
    theme: { light: "#2a78d6", dark: "#3987e5" },
  },
  replies: {
    label: "Patient replies",
    theme: { light: "#eb6834", dark: "#d95926" },
  },
} satisfies ChartConfig;

function shortDate(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

export function OutreachTrend({
  trend,
}: {
  trend: OutreachDashboard["trend"];
}) {
  const last = trend.length - 1;
  const endLabel =
    (key: "sent" | "replies") =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (props: any) => {
      const { x, y, index, value } = props as {
        x: number;
        y: number;
        index: number;
        value: number;
      };
      if (index !== last) return <g />;
      return (
        <text x={x + 6} y={y} dy={4} fontSize={11} className="fill-foreground">
          {value} {key === "sent" ? "sent" : "replies"}
        </text>
      );
    };
  return (
    <div className="p-4">
      <ChartContainer config={trendConfig} className="aspect-auto h-56 w-full">
        <LineChart
          data={trend}
          margin={{ top: 8, right: 64, bottom: 0, left: -16 }}
          accessibilityLayer
        >
          <CartesianGrid vertical={false} strokeOpacity={0.4} />
          <XAxis
            dataKey="date"
            tickFormatter={shortDate}
            tickLine={false}
            axisLine={false}
            minTickGap={24}
          />
          <YAxis
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            width={40}
          />
          <ChartTooltip
            cursor={{ strokeOpacity: 0.3 }}
            content={
              <ChartTooltipContent
                labelFormatter={(v) => shortDate(String(v))}
              />
            }
          />
          <ChartLegend content={<ChartLegendContent />} />
          <Line
            dataKey="sent"
            type="linear"
            stroke="var(--color-sent)"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
            activeDot={{ r: 4 }}
            label={endLabel("sent")}
          />
          <Line
            dataKey="replies"
            type="linear"
            stroke="var(--color-replies)"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
            activeDot={{ r: 4 }}
            label={endLabel("replies")}
          />
        </LineChart>
      </ChartContainer>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground hover:text-primary">
          Show as table
        </summary>
        <table className="mt-2 w-full text-left text-xs">
          <thead>
            <tr className="text-muted-foreground">
              <th className="py-1 font-medium">Date</th>
              <th className="py-1 font-medium">Sent</th>
              <th className="py-1 font-medium">Replies</th>
            </tr>
          </thead>
          <tbody>
            {trend.map((t) => (
              <tr key={t.date} className="border-t border-border">
                <td className="py-1">{shortDate(t.date)}</td>
                <td className="py-1">{t.sent}</td>
                <td className="py-1">{t.replies}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
