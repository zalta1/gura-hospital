import { Bar, BarChart, LabelList, XAxis, YAxis } from "recharts";
import { UserX } from "lucide-react";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { CampFunnel } from "@/lib/trackb/types";

/* Single measure → one hue (validated categorical slot 1, light/dark steps). */
const funnelConfig = {
  count: { label: "Attendees", theme: { light: "#2a78d6", dark: "#3987e5" } },
} satisfies ChartConfig;

/** Reached → replied → booked, with "lost" as its own figure (it is an exit, not a stage). */
export function OutreachFunnel({ funnel }: { funnel: CampFunnel }) {
  const base = funnel.attended || 1;
  const data = [
    { stage: "Attended", count: funnel.attended },
    { stage: "Consented", count: funnel.consented },
    { stage: "Reached", count: funnel.reached },
    { stage: "Replied", count: funnel.replied },
    { stage: "Booked", count: funnel.booked },
  ].map((d) => ({
    ...d,
    label: `${d.count} · ${Math.round((d.count / base) * 100)}%`,
  }));

  return (
    <div className="grid gap-4 p-4 md:grid-cols-[1fr_auto]">
      <div>
        <ChartContainer
          config={funnelConfig}
          className="aspect-auto h-52 w-full"
        >
          <BarChart
            data={data}
            layout="vertical"
            margin={{ top: 0, right: 72, bottom: 0, left: 8 }}
            barCategoryGap={6}
          >
            <XAxis
              type="number"
              hide
              domain={[0, Math.max(1, funnel.attended)]}
            />
            <YAxis
              type="category"
              dataKey="stage"
              tickLine={false}
              axisLine={false}
              width={80}
            />
            <ChartTooltip
              cursor={{ fillOpacity: 0.06 }}
              content={<ChartTooltipContent hideIndicator />}
            />
            <Bar
              dataKey="count"
              fill="var(--color-count)"
              radius={[0, 4, 4, 0]}
              minPointSize={2}
              isAnimationActive={false}
            >
              <LabelList
                dataKey="label"
                // Plain <text> so the label never wraps to the bar's width.
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                content={(props: any) => {
                  const { x, y, width, height, value } = props as {
                    x: number;
                    y: number;
                    width: number;
                    height: number;
                    value: string;
                  };
                  return (
                    <text
                      x={x + width + 6}
                      y={y + height / 2}
                      dominantBaseline="central"
                      fontSize={12}
                      className="fill-foreground"
                    >
                      {value}
                    </text>
                  );
                }}
              />
            </Bar>
          </BarChart>
        </ChartContainer>
        <details className="mt-1 text-sm">
          <summary className="cursor-pointer text-xs text-muted-foreground hover:text-primary">
            Show as table
          </summary>
          <table className="mt-2 w-full text-left text-xs">
            <tbody>
              {data.map((d) => (
                <tr key={d.stage} className="border-t border-border">
                  <td className="py-1">{d.stage}</td>
                  <td className="py-1">{d.label}</td>
                </tr>
              ))}
              <tr className="border-t border-border">
                <td className="py-1">Lost</td>
                <td className="py-1">{funnel.lost}</td>
              </tr>
            </tbody>
          </table>
        </details>
      </div>
      <div className="flex min-w-36 flex-col justify-center rounded-md border border-border bg-surface p-4">
        <p className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-muted-foreground">
          <UserX className="size-3.5" aria-hidden /> Lost
        </p>
        <p className="mt-1 font-display text-3xl text-primary">{funnel.lost}</p>
        <p className="text-xs text-muted-foreground">
          No response after final reminder or declined
        </p>
      </div>
    </div>
  );
}
