import { Stethoscope } from "lucide-react";
import { Pill } from "@/components/trackb/StatusBadge";
import type { RiskFlag } from "@/lib/trackb/types";

/**
 * Camp screening flag. Always worded "Needs nurse review" — never a diagnosis
 * (spec §5.4). The reading and the rule that triggered it are in the tooltip
 * and screen-reader text.
 */
export function RiskFlagBadge({ flag }: { flag: RiskFlag }) {
  const what = flag.code === "bp" ? "BP" : "Glucose";
  return (
    <span title={`${flag.label}: ${flag.reading}`}>
      <Pill tone="amber" icon={Stethoscope}>
        Needs nurse review · {what} {flag.reading}
      </Pill>
    </span>
  );
}

export function RiskFlagList({ flags }: { flags: RiskFlag[] }) {
  if (flags.length === 0)
    return <span className="text-xs text-muted-foreground">No flags</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {flags.map((f) => (
        <RiskFlagBadge key={f.code} flag={f} />
      ))}
    </div>
  );
}
