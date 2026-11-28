/**
 * Consistent status badges (spec §6): Active, Paused, Completed, Stopped,
 * Pending, Sent, Failed, Needs nurse review — plus consent and alert states.
 * Every badge carries text (and an icon where it signals risk), never colour alone.
 */
import {
  AlertOctagon,
  AlertTriangle,
  Ban,
  CheckCircle2,
  CircleDashed,
  CircleSlash,
  Clock,
  PauseCircle,
  PlayCircle,
  ShieldCheck,
  ShieldOff,
  ShieldQuestion,
  XCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { severityLabel } from "@/lib/trackb/reply-rules";
import type {
  AlertSeverity,
  AlertStatus,
  AttendeeOutreachStatus,
  ConsentStatus,
  JourneyStatus,
  MessageStatus,
  StepStatus,
} from "@/lib/trackb/types";

type Tone = "navy" | "gold" | "green" | "red" | "muted" | "amber";

const TONES: Record<Tone, string> = {
  navy: "border-primary/30 bg-primary/5 text-primary",
  gold: "border-gold/60 bg-gold/15 text-primary",
  green:
    "border-emerald-600/30 bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  red: "border-destructive/40 bg-destructive/10 text-destructive",
  amber:
    "border-amber-500/40 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  muted: "border-border bg-muted text-muted-foreground",
};

export function Pill({
  tone,
  icon: Icon,
  children,
  className,
}: {
  tone: Tone;
  icon?: LucideIcon;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium",
        TONES[tone],
        className,
      )}
    >
      {Icon ? <Icon className="size-3" aria-hidden /> : null}
      {children}
    </span>
  );
}

const JOURNEY: Record<JourneyStatus, [Tone, LucideIcon, string]> = {
  active: ["navy", PlayCircle, "Active"],
  paused: ["amber", PauseCircle, "Paused"],
  completed: ["green", CheckCircle2, "Completed"],
  stopped: ["muted", Ban, "Stopped"],
};
export function JourneyStatusBadge({ status }: { status: JourneyStatus }) {
  const [tone, icon, label] = JOURNEY[status];
  return (
    <Pill tone={tone} icon={icon}>
      {label}
    </Pill>
  );
}

const STEP: Record<StepStatus, [Tone, LucideIcon, string]> = {
  pending: ["gold", Clock, "Pending"],
  sent: ["green", CheckCircle2, "Sent"],
  skipped: ["muted", CircleSlash, "Skipped"],
  failed: ["red", XCircle, "Failed"],
};
export function StepStatusBadge({ status }: { status: StepStatus }) {
  const [tone, icon, label] = STEP[status];
  return (
    <Pill tone={tone} icon={icon}>
      {label}
    </Pill>
  );
}

const MESSAGE: Record<MessageStatus, [Tone, string]> = {
  draft: ["gold", "Draft — awaiting approval"],
  sent: ["green", "Sent"],
  failed: ["red", "Failed"],
  rejected: ["muted", "Rejected"],
  received: ["navy", "Received"],
};
export function MessageStatusBadge({ status }: { status: MessageStatus }) {
  const [tone, label] = MESSAGE[status];
  return <Pill tone={tone}>{label}</Pill>;
}

const CONSENT: Record<ConsentStatus, [Tone, LucideIcon, string]> = {
  given: ["green", ShieldCheck, "Consent given"],
  missing: ["amber", ShieldQuestion, "No consent"],
  withdrawn: ["red", ShieldOff, "Consent withdrawn"],
};
export function ConsentBadge({ consent }: { consent: ConsentStatus }) {
  const [tone, icon, label] = CONSENT[consent];
  return (
    <Pill tone={tone} icon={icon}>
      {label}
    </Pill>
  );
}

export function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  const tone: Tone =
    severity === "emergency"
      ? "red"
      : severity === "high"
        ? "amber"
        : severity === "medium"
          ? "gold"
          : "muted";
  const icon = severity === "emergency" ? AlertOctagon : AlertTriangle;
  return (
    <Pill
      tone={tone}
      icon={icon}
      className={severity === "emergency" ? "font-semibold" : ""}
    >
      {severityLabel(severity)}
    </Pill>
  );
}

const ALERT: Record<AlertStatus, [Tone, string]> = {
  open: ["red", "Open"],
  acknowledged: ["gold", "Acknowledged"],
  resolved: ["green", "Resolved"],
};
export function AlertStatusBadge({ status }: { status: AlertStatus }) {
  const [tone, label] = ALERT[status];
  return <Pill tone={tone}>{label}</Pill>;
}

const OUTREACH: Record<AttendeeOutreachStatus, [Tone, LucideIcon, string]> = {
  not_started: ["muted", CircleDashed, "Not started"],
  no_consent: ["amber", ShieldQuestion, "No consent"],
  reached: ["navy", Clock, "Reached · no reply"],
  replied: ["gold", CheckCircle2, "Replied"],
  booked: ["green", CheckCircle2, "Booked"],
  lost: ["red", XCircle, "Lost"],
  declined: ["muted", XCircle, "Declined"],
};
export function OutreachStatusBadge({
  status,
}: {
  status: AttendeeOutreachStatus;
}) {
  const [tone, icon, label] = OUTREACH[status];
  return (
    <Pill tone={tone} icon={icon}>
      {label}
    </Pill>
  );
}
