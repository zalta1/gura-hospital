import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Siren } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { boothCopy, RELATIONSHIPS, serviceLabel, type BoothLang, type BoothRelationship } from "@/lib/booth/i18n";
import { listVisitTariffs, type VisitTariff } from "@/lib/payments/checkout";
import { formatKenyanPrice } from "@/lib/payments/money";

export const Route = createFileRoute("/booth")({
  head: () => ({
    meta: [
      { title: "Outpatient kiosk | Gura Hospital" },
      { name: "description", content: "Walk-in check-in for Gura Hospital outpatient services." },
    ],
  }),
  component: BoothKiosk,
});

type Step = "welcome" | "details" | "pay" | "ticket";
type Mode = "new" | "existing";

type LookupState = {
  maskedName: string;
  lookupToken: string;
  accountActivated: boolean;
};

type TicketState = {
  publicCode: string;
  patientName: string;
  tariffName: string;
  amountKsh: number;
  relationship: string;
  accountActivated: boolean;
  simulated: boolean;
};

const IDLE_SECONDS = 45;
const GENERAL_CONSULTATION = "general-consultation";

function ServicePicker({
  lang,
  tariffs,
  tariffId,
  onSelect,
}: {
  lang: BoothLang;
  tariffs: VisitTariff[];
  tariffId: string;
  onSelect: (id: string) => void;
}) {
  const copy = boothCopy(lang);
  const general = tariffs.find((row) => row.code === GENERAL_CONSULTATION) ?? null;
  const others = tariffs.filter((row) => row.code !== GENERAL_CONSULTATION);

  return (
    <div className="space-y-4" data-testid="booth-services">
      <div>
        <h2 className="font-display text-4xl text-primary">{copy.service}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{copy.priceNote}</p>
      </div>
      {general ? (
        <button
          type="button"
          data-testid="booth-general-consultation"
          aria-pressed={tariffId === general.id}
          onClick={() => onSelect(general.id)}
          className={`flex w-full min-h-40 flex-col gap-4 rounded-3xl border-4 px-6 py-6 text-left shadow-card sm:flex-row sm:items-center sm:justify-between ${
            tariffId === general.id
              ? "border-gold bg-primary text-primary-foreground ring-4 ring-gold"
              : "border-gold bg-gold/20"
          }`}
        >
          <span className="min-w-0">
            <span className="inline-flex rounded-full bg-gold px-3 py-1 text-sm font-bold uppercase tracking-wide text-gold-foreground">
              {copy.mostCommon}
            </span>
            <span className="mt-3 block font-display text-3xl leading-tight sm:text-4xl">
              {serviceLabel(lang, general.code, general.name)}
            </span>
            <span className={`mt-2 block max-w-xl text-base ${tariffId === general.id ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
              {copy.generalBlurb}
            </span>
          </span>
          <span className="shrink-0 text-left sm:text-right">
            <span className="block text-2xl font-bold">{formatKenyanPrice(general.amount_ksh)}</span>
            {tariffId === general.id ? (
              <span className="mt-2 inline-flex rounded-full bg-gold px-3 py-1 text-sm font-bold text-gold-foreground">
                {copy.selectedService}
              </span>
            ) : null}
          </span>
        </button>
      ) : null}
      <h3 className="pt-2 text-xl font-semibold text-primary">{copy.otherClinics}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {others.map((tariff) => {
          const selected = tariffId === tariff.id;
          return (
            <button
              key={tariff.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(tariff.id)}
              className={`flex min-h-20 items-center justify-between gap-4 rounded-2xl border-2 px-4 text-left ${
                selected
                  ? "border-gold bg-primary text-primary-foreground ring-4 ring-gold"
                  : "border-border bg-card"
              }`}
            >
              <span>
                <span className="block text-base font-semibold">{serviceLabel(lang, tariff.code, tariff.name)}</span>
                {selected ? <span className="mt-1 block text-xs font-bold uppercase tracking-wide text-gold">{copy.selectedService}</span> : null}
              </span>
              <span className="shrink-0 text-sm font-semibold">{formatKenyanPrice(tariff.amount_ksh)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ageYears(dob: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const born = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(born.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - born.getFullYear();
  const month = today.getMonth() - born.getMonth();
  if (month < 0 || (month === 0 && today.getDate() < born.getDate())) age -= 1;
  return age;
}

function BoothKiosk() {
  const [lang, setLang] = useState<BoothLang>("en");
  const [step, setStep] = useState<Step>("welcome");
  const [mode, setMode] = useState<Mode>("new");
  const [relationship, setRelationship] = useState<BoothRelationship>("myself");
  const [fullName, setFullName] = useState("");
  const [dob, setDob] = useState("");
  const [phone, setPhone] = useState("");
  const [nationalId, setNationalId] = useState("");
  const [guardianId, setGuardianId] = useState("");
  const [lookup, setLookup] = useState<LookupState | null>(null);
  const [tariffs, setTariffs] = useState<VisitTariff[]>([]);
  const [tariffId, setTariffId] = useState("");
  const [testPayments, setTestPayments] = useState(false);
  const [ticket, setTicket] = useState<TicketState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(IDLE_SECONDS);
  const copy = boothCopy(lang);
  const dependent = relationship !== "myself";
  const minor = ageYears(dob);
  const idOptional = mode === "new" && minor !== null && minor < 18;
  const selected = tariffs.find((row) => row.id === tariffId) ?? null;

  const resetSession = useCallback(() => {
    setStep("welcome");
    setMode("new");
    setRelationship("myself");
    setFullName("");
    setDob("");
    setPhone("");
    setNationalId("");
    setGuardianId("");
    setLookup(null);
    setTariffId("");
    setTicket(null);
    setError(null);
    setBusy(false);
    setSecondsLeft(IDLE_SECONDS);
  }, []);

  useEffect(() => {
    const bump = () => setSecondsLeft(IDLE_SECONDS);
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    const timer = window.setInterval(() => {
      setSecondsLeft((current) => (current <= 1 ? 0 : current - 1));
    }, 1000);
    return () => {
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (secondsLeft === 0) resetSession();
  }, [resetSession, secondsLeft]);

  useEffect(() => {
    let active = true;
    void listVisitTariffs()
      .then((rows) => {
        if (!active) return;
        setTariffs(rows);
      })
      .catch(() => {
        if (active) setError(copy.notFound);
      });
    void fetch("/api/payments/config")
      .then((response) => response.json())
      .then((body: { testPaymentsEnabled?: boolean }) => {
        if (active) setTestPayments(body.testPaymentsEnabled === true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [copy.notFound]);

  async function findRecord() {
    setError(null);
    setLookup(null);
    setBusy(true);
    try {
      const response = await fetch("/api/booth/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relationship,
          phone,
          ...(relationship === "myself" ? { nationalId } : { fullName }),
        }),
      });
      const body = (await response.json()) as {
        matched?: boolean;
        limited?: boolean;
        maskedName?: string | null;
        lookupToken?: string | null;
        accountActivated?: boolean;
        message?: string;
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || copy.notFound);
      if (body.limited) {
        setError(copy.limited);
        return;
      }
      if (!body.matched || !body.lookupToken || !body.maskedName) {
        setError(copy.notFound);
        return;
      }
      setLookup({
        maskedName: body.maskedName,
        lookupToken: body.lookupToken,
        accountActivated: body.accountActivated === true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.notFound);
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (!selected) return;
    setError(null);
    setBusy(true);
    try {
      const response = await fetch("/api/booth/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "existing"
            ? { tariffId: selected.id, lookupToken: lookup?.lookupToken }
            : {
                tariffId: selected.id,
                registration: {
                  relationship,
                  fullName,
                  dob,
                  phone,
                  ...(nationalId.trim() ? { nationalId } : {}),
                  ...(dependent && guardianId.trim() ? { guardianNationalId: guardianId } : {}),
                },
              },
        ),
      });
      const body = (await response.json()) as {
        ok?: boolean;
        error?: string;
        simulated?: boolean;
        ticket?: TicketState;
      };
      if (!response.ok || !body.ticket?.publicCode) throw new Error(body.error || copy.mpesaOff);
      setTicket({ ...body.ticket, simulated: body.simulated === true });
      setNationalId("");
      setGuardianId("");
      setStep("ticket");
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.mpesaOff);
    } finally {
      setBusy(false);
    }
  }

  const detailsReady =
    mode === "existing"
      ? Boolean(lookup && selected)
      : Boolean(fullName.trim() && dob && phone.trim() && selected && (idOptional || nationalId.trim()));

  return (
    <div className="min-h-screen bg-background text-foreground">
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .booth-slip, .booth-slip * { visibility: visible !important; }
          .booth-slip { position: absolute; inset: 0; background: white; }
        }
      `}</style>
      <div className="bg-destructive px-6 py-4 text-center text-white" data-testid="booth-emergency">
        <p className="mx-auto flex max-w-5xl items-center justify-center gap-3 text-lg font-semibold leading-snug sm:text-xl">
          <Siren className="size-7 shrink-0" aria-hidden="true" />
          {copy.emergency}
        </p>
      </div>
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">{copy.kicker}</p>
          <p className="font-display text-3xl text-primary">{copy.hospital}</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-full bg-surface p-1" role="group" aria-label="Language">
            <button
              type="button"
              data-testid="booth-lang-en"
              className={`min-h-12 rounded-full px-5 text-base font-semibold ${lang === "en" ? "bg-primary text-primary-foreground" : ""}`}
              onClick={() => setLang("en")}
            >
              English
            </button>
            <button
              type="button"
              data-testid="booth-lang-sw"
              className={`min-h-12 rounded-full px-5 text-base font-semibold ${lang === "sw" ? "bg-primary text-primary-foreground" : ""}`}
              onClick={() => setLang("sw")}
            >
              Kiswahili
            </button>
          </div>
          <button type="button" className="min-h-12 rounded-full border border-primary px-4 text-sm font-semibold text-primary" onClick={resetSession}>
            {copy.startOver}
          </button>
        </div>
      </div>
      <p className="px-6 pb-2 text-center text-sm text-muted-foreground" data-testid="booth-countdown">
        {copy.resetsIn} {secondsLeft} {copy.seconds}
      </p>

      <main className="mx-auto max-w-6xl px-6 pb-16">
        {step === "welcome" ? (
          <section className="py-8" data-testid="booth-welcome">
            <h1 className="font-display text-5xl text-primary">{copy.welcomeTitle}</h1>
            <p className="mt-3 max-w-2xl text-lg text-muted-foreground">{copy.welcomeBody}</p>
            <div className="mt-10 grid gap-6 sm:grid-cols-2">
              <button
                type="button"
                data-testid="booth-new"
                className="min-h-40 rounded-2xl bg-primary px-8 text-left text-3xl font-semibold text-primary-foreground shadow-card"
                onClick={() => {
                  setMode("new");
                  setLookup(null);
                  setError(null);
                  setStep("details");
                }}
              >
                {copy.newPatient}
              </button>
              <button
                type="button"
                data-testid="booth-existing"
                className="min-h-40 rounded-2xl border-2 border-primary bg-card px-8 text-left text-3xl font-semibold text-primary shadow-card"
                onClick={() => {
                  setMode("existing");
                  setLookup(null);
                  setError(null);
                  setStep("details");
                }}
              >
                {copy.existingPatient}
              </button>
            </div>
          </section>
        ) : null}

        {step === "details" ? (
          <section className="space-y-10" data-testid="booth-details">
            <div className="grid gap-8 lg:grid-cols-2">
              <div className="space-y-6">
              <div>
                <h1 className="font-display text-4xl text-primary">{copy.who}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{mode === "new" ? copy.newPatient : copy.existingPatient}</p>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="booth-relationship">
                {RELATIONSHIPS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`min-h-16 rounded-xl border px-3 text-lg font-semibold ${
                      relationship === item ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"
                    }`}
                    onClick={() => {
                      setRelationship(item);
                      setLookup(null);
                      setError(null);
                    }}
                  >
                    {copy.relationship[item]}
                  </button>
                ))}
              </div>
              </div>
              <div className="space-y-4 rounded-2xl border border-border bg-card p-5">
                <h2 className="text-xl font-semibold text-primary">{copy.details}</h2>
                {mode === "new" || dependent ? (
                  <div className="space-y-2">
                    <Label htmlFor="booth-name" className="text-base">{copy.fullName}</Label>
                    <Input id="booth-name" className="h-14 text-lg" autoComplete="off" value={fullName} onChange={(event) => { setFullName(event.target.value); setLookup(null); }} />
                  </div>
                ) : null}
                {mode === "new" ? (
                  <div className="space-y-2">
                    <Label htmlFor="booth-dob" className="text-base">{copy.dob}</Label>
                    <Input id="booth-dob" type="date" className="h-14 text-lg" autoComplete="off" value={dob} onChange={(event) => setDob(event.target.value)} />
                  </div>
                ) : null}
                <div className="space-y-2">
                  <Label htmlFor="booth-phone" className="text-base">{dependent ? copy.guardianPhone : copy.phone}</Label>
                  <Input id="booth-phone" type="tel" className="h-14 text-lg" autoComplete="off" placeholder="+254 7XX XXX XXX" value={phone} onChange={(event) => { setPhone(event.target.value); setLookup(null); }} />
                </div>
                {mode === "new" || relationship === "myself" ? (
                  <div className="space-y-2">
                    <Label htmlFor="booth-id" className="text-base">{copy.nationalId}</Label>
                    <Input id="booth-id" className="h-14 text-lg" autoComplete="off" inputMode="numeric" value={nationalId} onChange={(event) => { setNationalId(event.target.value); setLookup(null); }} />
                    {mode === "new" ? <p className="text-sm text-muted-foreground">{copy.nationalIdHint}</p> : null}
                  </div>
                ) : null}
                {mode === "new" && dependent ? (
                  <div className="space-y-2">
                    <Label htmlFor="booth-guardian-id" className="text-base">{copy.guardianId}</Label>
                    <Input id="booth-guardian-id" className="h-14 text-lg" autoComplete="off" inputMode="numeric" value={guardianId} onChange={(event) => setGuardianId(event.target.value)} />
                    <p className="text-sm text-muted-foreground">{copy.guardianIdHint}</p>
                  </div>
                ) : null}
                {mode === "existing" ? (
                  <Button type="button" variant="outlineNavy" className="h-14 w-full text-base" disabled={busy} onClick={() => void findRecord()}>
                    {copy.find}
                  </Button>
                ) : null}
                {lookup ? (
                  <div className="rounded-xl bg-surface px-4 py-4" data-testid="booth-match">
                    <p className="text-sm text-muted-foreground">{copy.found}</p>
                    <p className="text-3xl font-semibold text-primary">{lookup.maskedName}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{copy.continueIf}</p>
                  </div>
                ) : null}
              </div>
            </div>
            <div className="space-y-4">
              <ServicePicker
                lang={lang}
                tariffs={tariffs}
                tariffId={tariffId}
                onSelect={setTariffId}
              />
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <Button type="button" variant="gold" className="h-14 w-full text-base" disabled={!detailsReady} onClick={() => setStep("pay")}>
                {copy.continuePay}
              </Button>
            </div>
          </section>
        ) : null}

        {step === "pay" && selected ? (
          <section className="mx-auto max-w-2xl space-y-6 py-6">
            <h1 className="font-display text-4xl text-primary">{copy.payTitle}</h1>
            <div className="rounded-xl border border-gold/50 bg-surface px-4 py-3 text-sm">{testPayments ? copy.testBanner : copy.mpesaOff}</div>
            <div className="rounded-2xl border border-border bg-card p-6 text-lg">
              <p className="font-semibold">{serviceLabel(lang, selected.code, selected.name)}</p>
              <p className="mt-2">{formatKenyanPrice(selected.amount_ksh)}</p>
              <p className="mt-2 text-base text-muted-foreground">
                {lookup ? lookup.maskedName : fullName} · {copy.relationship[relationship]}
              </p>
            </div>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <Button type="button" variant="gold" className="h-16 w-full text-lg" disabled={busy || !testPayments} onClick={() => void pay()}>
              {busy ? copy.paying : copy.pay}
            </Button>
          </section>
        ) : null}

        {step === "ticket" && ticket ? (
          <section className="booth-slip mx-auto max-w-2xl rounded-2xl border border-border bg-card px-8 py-10 text-center shadow-card" data-testid="booth-ticket">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">{copy.ticketKicker}</p>
            <p className="mt-3 font-mono text-6xl font-bold tracking-[0.14em] text-primary" data-testid="booth-ticket-code">
              {ticket.publicCode}
            </p>
            <p className="mt-3 text-sm text-muted-foreground">{copy.showCode}</p>
            <div className="mt-4 flex justify-center gap-2">
              <span className="rounded-full bg-primary px-3 py-1 text-sm font-semibold text-primary-foreground">{copy.walkIn}</span>
              {ticket.relationship !== "myself" ? (
                <span className="rounded-full border border-primary px-3 py-1 text-sm font-semibold text-primary">
                  {copy.relationship[ticket.relationship as BoothRelationship] ?? ticket.relationship}
                </span>
              ) : null}
            </div>
            <dl className="mx-auto mt-6 max-w-sm space-y-2 text-left text-base">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{copy.patientLabel}</dt>
                <dd>{ticket.patientName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{copy.serviceLabel}</dt>
                <dd>{ticket.tariffName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{copy.paid}</dt>
                <dd>{formatKenyanPrice(ticket.amountKsh)}</dd>
              </div>
            </dl>
            <p className="mt-6 text-sm text-muted-foreground" data-testid="booth-account-note">
              {ticket.accountActivated ? copy.activated : copy.unactivated}
            </p>
            <div className="mt-8 flex flex-col gap-3 print:hidden">
              <Button type="button" variant="gold" className="h-14 text-base" data-testid="booth-print" onClick={() => window.print()}>
                {copy.print}
              </Button>
              <Button type="button" variant="outlineNavy" className="h-14 text-base" onClick={resetSession}>
                {copy.another}
              </Button>
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
