import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { RiskFlagList } from "@/components/trackb/RiskFlagBadge";
import { Field, selectClass } from "@/components/trackb/ui";
import { TRACKB_KEY, errorMessage } from "@/lib/trackb/hooks";
import { checkInAttendee } from "@/lib/trackb/queries";
import {
  RISK_THRESHOLDS,
  describeThresholds,
  evaluateRiskFlags,
} from "@/lib/trackb/risk-rules";
import { LANGUAGES } from "@/lib/trackb/templates";
import type { Language } from "@/lib/trackb/types";

const EMPTY = {
  displayName: "",
  phone: "",
  language: "en" as Language,
  consent: false,
  systolic: "",
  diastolic: "",
  glucose: "",
};

function num(v: string) {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

/** Attendee check-in: details, consent, preferred language and configured readings (spec §5.4). */
export function CampCheckInForm({ campId }: { campId: string }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const queryClient = useQueryClient();

  const readings = {
    systolic: num(form.systolic),
    diastolic: num(form.diastolic),
    glucose: num(form.glucose),
  };
  const validReadings = Object.values(readings).every(
    (v) => v === null || !Number.isNaN(v),
  );
  const previewFlags = validReadings ? evaluateRiskFlags(readings) : [];

  const save = useMutation({
    mutationFn: () =>
      checkInAttendee(campId, {
        displayName: form.displayName,
        phone: form.phone,
        language: form.language,
        consent: form.consent,
        ...readings,
      }),
    onSuccess: async () => {
      toast.success(`${form.displayName.trim()} checked in`, {
        description: form.consent
          ? "Ready for follow-up."
          : "No contact consent — will not be contacted.",
      });
      setForm(EMPTY);
      setErrors({});
      await queryClient.invalidateQueries({ queryKey: [TRACKB_KEY] });
      document.getElementById("checkin-name")?.focus();
    },
    onError: (e) =>
      toast.error("Check-in failed", { description: errorMessage(e) }),
  });

  function validate() {
    const next: Record<string, string> = {};
    if (!form.displayName.trim())
      next["displayName"] = "Enter the attendee's name.";
    if (form.consent && !/^[+\d][\d\s-]{6,}$/.test(form.phone.trim()))
      next["phone"] = "Enter a phone number to contact this attendee.";
    const ranges: [keyof typeof readings, number, number][] = [
      ["systolic", 60, 260],
      ["diastolic", 30, 160],
      ["glucose", 20, 700],
    ];
    for (const [k, lo, hi] of ranges) {
      const v = readings[k];
      if (v !== null && (Number.isNaN(v) || v < lo || v > hi))
        next[k] = `Enter a value between ${lo} and ${hi}.`;
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  const setText =
    (k: "displayName" | "phone" | "systolic" | "diastolic" | "glucose") =>
    (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [k]: e.target.value }));

  const err = (k: string) =>
    errors[k] ? (
      <p id={`checkin-${k}-err`} className="text-xs text-destructive">
        {errors[k]}
      </p>
    ) : null;

  return (
    <form
      noValidate
      className="space-y-4 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (validate()) save.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Full name" htmlFor="checkin-name">
          <Input
            id="checkin-name"
            value={form.displayName}
            onChange={setText("displayName")}
            autoComplete="off"
            aria-invalid={Boolean(errors["displayName"])}
            aria-describedby="checkin-displayName-err"
          />
          {err("displayName")}
        </Field>
        <Field
          label="Phone"
          htmlFor="checkin-phone"
          hint="Synthetic numbers only in demo"
        >
          <Input
            id="checkin-phone"
            type="tel"
            inputMode="tel"
            value={form.phone}
            onChange={setText("phone")}
            aria-invalid={Boolean(errors["phone"])}
            aria-describedby="checkin-phone-err"
          />
          {err("phone")}
        </Field>
        <Field label="Preferred language" htmlFor="checkin-lang">
          <select
            id="checkin-lang"
            className={selectClass}
            value={form.language}
            onChange={(e) =>
              setForm((f) => ({ ...f, language: e.target.value as Language }))
            }
          >
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label} ({l.native})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Systolic (mmHg)" htmlFor="checkin-sys">
          <Input
            id="checkin-sys"
            inputMode="numeric"
            value={form.systolic}
            onChange={setText("systolic")}
            aria-invalid={Boolean(errors["systolic"])}
            aria-describedby="checkin-systolic-err"
          />
          {err("systolic")}
        </Field>
        <Field label="Diastolic (mmHg)" htmlFor="checkin-dia">
          <Input
            id="checkin-dia"
            inputMode="numeric"
            value={form.diastolic}
            onChange={setText("diastolic")}
            aria-invalid={Boolean(errors["diastolic"])}
            aria-describedby="checkin-diastolic-err"
          />
          {err("diastolic")}
        </Field>
        <Field
          label={`Glucose (${RISK_THRESHOLDS.glucoseUnit})`}
          htmlFor="checkin-glu"
        >
          <Input
            id="checkin-glu"
            inputMode="decimal"
            value={form.glucose}
            onChange={setText("glucose")}
            aria-invalid={Boolean(errors["glucose"])}
            aria-describedby="checkin-glucose-err"
          />
          {err("glucose")}
        </Field>
      </div>

      <div className="flex items-start gap-2 rounded-md border border-border bg-surface p-3">
        <Checkbox
          id="checkin-consent"
          checked={form.consent}
          onCheckedChange={(v) =>
            setForm((f) => ({ ...f, consent: v === true }))
          }
          className="mt-0.5"
        />
        <label htmlFor="checkin-consent" className="text-sm">
          <span className="font-medium text-primary">
            Attendee agrees to be contacted
          </span>{" "}
          by SMS or phone about a follow-up visit. Without consent they are
          registered but never contacted.
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">
          <span className="mr-2 text-xs uppercase tracking-wider text-muted-foreground">
            Screening flags
          </span>
          <RiskFlagList flags={previewFlags} />
          <p className="mt-1 text-xs text-muted-foreground">
            Rule: {describeThresholds()}
          </p>
        </div>
        <Button type="submit" variant="gold" disabled={save.isPending}>
          <UserPlus /> {save.isPending ? "Saving…" : "Check in attendee"}
        </Button>
      </div>
    </form>
  );
}
