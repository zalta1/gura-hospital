import { Link } from "@tanstack/react-router";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RiskFlagList } from "@/components/trackb/RiskFlagBadge";
import {
  ConsentBadge,
  OutreachStatusBadge,
} from "@/components/trackb/StatusBadge";
import { RISK_THRESHOLDS } from "@/lib/trackb/risk-rules";
import { languageLabel } from "@/lib/trackb/templates";
import type { CampAttendeeItem } from "@/lib/trackb/types";

/** Attendee list with outreach + consent status and review flags (spec §5.4). */
export function AttendeeTable({ rows }: { rows: CampAttendeeItem[] }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Attendee</TableHead>
            <TableHead>Readings</TableHead>
            <TableHead>Screening flags</TableHead>
            <TableHead>Consent</TableHead>
            <TableHead>Outreach</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((a) => (
            <TableRow key={a.id}>
              <TableCell>
                <p className="font-medium text-primary">{a.patient.ref}</p>
                <p className="text-xs text-muted-foreground">
                  {a.patient.displayName} · {languageLabel(a.patient.language)}
                </p>
              </TableCell>
              <TableCell className="whitespace-nowrap text-sm">
                <p>
                  BP {a.systolic ?? "—"}/{a.diastolic ?? "—"}
                </p>
                <p className="text-xs text-muted-foreground">
                  Glucose {a.glucose ?? "—"}{" "}
                  {a.glucose !== null ? RISK_THRESHOLDS.glucoseUnit : ""}
                </p>
              </TableCell>
              <TableCell>
                <RiskFlagList flags={a.riskFlags} />
              </TableCell>
              <TableCell>
                <ConsentBadge consent={a.patient.consent} />
              </TableCell>
              <TableCell>
                <div className="flex flex-col items-start gap-1">
                  <OutreachStatusBadge status={a.outreachStatus} />
                  {a.journeyId ? (
                    <Link
                      to="/admin/outreach/$journeyId"
                      params={{ journeyId: a.journeyId }}
                      className="text-xs text-gold underline-offset-2 hover:underline"
                    >
                      Open journey
                    </Link>
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
