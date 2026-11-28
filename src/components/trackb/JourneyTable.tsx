import { Link } from "@tanstack/react-router";
import { FileEdit } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ConsentBadge,
  JourneyStatusBadge,
  Pill,
} from "@/components/trackb/StatusBadge";
import { formatDateTime } from "@/lib/portal/format";
import { TEMPLATES, languageLabel } from "@/lib/trackb/templates";
import type { JourneyListItem, JourneyType } from "@/lib/trackb/types";

export const JOURNEY_TYPE_LABEL: Record<JourneyType, string> = {
  discharge: "Discharge follow-up",
  camp: "Health camp follow-up",
  appointment: "Appointment follow-up",
};

export function JourneyTable({ rows }: { rows: JourneyListItem[] }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Patient ref</TableHead>
            <TableHead>Journey type</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Consent</TableHead>
            <TableHead>Last contact</TableHead>
            <TableHead>Next scheduled step</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((j) => (
            <TableRow key={j.id}>
              <TableCell>
                <Link
                  to="/admin/outreach/$journeyId"
                  params={{ journeyId: j.id }}
                  className="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {j.patient.ref}
                </Link>
                <p className="text-xs text-muted-foreground">
                  {j.patient.displayName} · {languageLabel(j.patient.language)}
                </p>
              </TableCell>
              <TableCell className="text-sm">
                {JOURNEY_TYPE_LABEL[j.type]}
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  <JourneyStatusBadge status={j.status} />
                  {j.pendingDrafts > 0 ? (
                    <Pill tone="gold" icon={FileEdit}>
                      {j.pendingDrafts} draft{j.pendingDrafts > 1 ? "s" : ""} to
                      review
                    </Pill>
                  ) : null}
                </div>
              </TableCell>
              <TableCell>
                <ConsentBadge consent={j.patient.consent} />
              </TableCell>
              <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                {j.lastContactAt ? formatDateTime(j.lastContactAt) : "—"}
              </TableCell>
              <TableCell className="text-sm">
                {j.nextStep && j.status === "active" ? (
                  <>
                    <p>{TEMPLATES[j.nextStep.template].label}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(j.nextStep.dueAt)} ·{" "}
                      {j.nextStep.channel.toUpperCase()}
                    </p>
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    {j.status === "paused" ? "On hold" : "—"}
                  </span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
