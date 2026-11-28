/**
 * Camp screening risk flags.
 *
 * These thresholds are PLACEHOLDERS for the demo. Real values must be set and
 * signed off by a clinician before use (spec §5.4, Definition of Done). Flags
 * mean "Needs nurse review" — they are never a diagnosis.
 */
import type { RiskFlag } from "@/lib/trackb/types";

export const RISK_THRESHOLDS = {
  systolicAtOrAbove: 140,
  diastolicAtOrAbove: 90,
  glucoseAtOrAbove: 200,
  glucoseUnit: "mg/dL",
  /** Set to the approving clinician's name once signed off. */
  approvedBy: null as string | null,
} as const;

export function thresholdsApproved() {
  return RISK_THRESHOLDS.approvedBy !== null;
}

export function evaluateRiskFlags(reading: {
  systolic: number | null;
  diastolic: number | null;
  glucose: number | null;
}): RiskFlag[] {
  const flags: RiskFlag[] = [];
  const { systolic, diastolic, glucose } = reading;
  if (
    (systolic !== null && systolic >= RISK_THRESHOLDS.systolicAtOrAbove) ||
    (diastolic !== null && diastolic >= RISK_THRESHOLDS.diastolicAtOrAbove)
  ) {
    flags.push({
      code: "bp",
      label: "Blood pressure at or above configured threshold",
      reading: `${systolic ?? "—"}/${diastolic ?? "—"} mmHg`,
    });
  }
  if (glucose !== null && glucose >= RISK_THRESHOLDS.glucoseAtOrAbove) {
    flags.push({
      code: "glucose",
      label: "Glucose at or above configured threshold",
      reading: `${glucose} ${RISK_THRESHOLDS.glucoseUnit}`,
    });
  }
  return flags;
}

export function describeThresholds() {
  const t = RISK_THRESHOLDS;
  return `BP ≥ ${t.systolicAtOrAbove}/${t.diastolicAtOrAbove} mmHg · glucose ≥ ${t.glucoseAtOrAbove} ${t.glucoseUnit}`;
}
