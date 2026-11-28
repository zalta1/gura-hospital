/**
 * Small shared building blocks for Gura Care screens, styled to match the
 * existing admin pages (navy section headers, card shadow, gold accents).
 */
import type { ReactNode } from "react";
import { AlertCircle, FlaskConical, Inbox, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-lg border border-border bg-card shadow-card",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3 rounded-t-lg border-b border-border bg-primary px-4 py-2 text-primary-foreground">
        <h3 className="text-sm font-medium">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="eyebrow">Gura Care</p>
        <h2 className="font-display text-2xl text-primary">{title}</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{description}</p>
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <p
      role="status"
      className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin" aria-hidden /> {label}
    </p>
  );
}

export function EmptyState({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <Inbox className="size-6 text-muted-foreground" aria-hidden />
      <p className="text-sm font-medium text-primary">{title}</p>
      {children ? (
        <div className="max-w-md text-sm text-muted-foreground">{children}</div>
      ) : null}
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="m-4 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{message}</span>
    </div>
  );
}

/** Required by build rule 11: a visible synthetic-data banner on every demo screen. */
export function SyntheticDataBanner({ demo }: { demo: boolean }) {
  return (
    <div
      role="note"
      className="flex flex-wrap items-center gap-2 rounded-md border border-gold/60 bg-gold/10 px-4 py-2 text-sm text-primary"
    >
      <FlaskConical className="size-4 shrink-0 text-gold" aria-hidden />
      <span className="font-semibold">Synthetic data.</span>
      <span className="text-muted-foreground">
        {demo
          ? "All patients are fictional and messaging is simulated — no real SMS, call or email is sent."
          : "Live mode: confirm the Track B backend is connected before contacting patients."}
      </span>
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={htmlFor}
        className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
      >
        {label}
      </label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
