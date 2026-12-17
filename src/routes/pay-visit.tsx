import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, ShieldCheck, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHero } from "@/components/site/PageHero";
import { RELATIONSHIPS, boothCopy, type BoothRelationship } from "@/lib/booth/i18n";
import { useAuth } from "@/lib/portal/auth";
import { beginVisitCheckout, listVisitTariffs, type VisitTariff } from "@/lib/payments/checkout";
import { formatKenyanPrice } from "@/lib/payments/money";

export const Route = createFileRoute("/pay-visit")({
  head: () => ({
    meta: [
      { title: "Pay for a visit | Gura Hospital" },
      {
        name: "description",
        content: "Book and pay for a visit online. The ticket enters the waiting-bay queue for the day you choose.",
      },
    ],
  }),
  component: PayVisitPage,
});

const RELATIONSHIP_LABEL = boothCopy("en").relationship;
const CLINIC_SLOTS = Array.from({ length: 18 }, (_, index) => {
  const minutes = 8 * 60 + index * 30;
  const hour = String(Math.floor(minutes / 60)).padStart(2, "0");
  const minute = String(minutes % 60).padStart(2, "0");
  return `${hour}:${minute}`;
});

type TicketView = {
  publicCode: string;
  amountKsh: number;
  tariffName: string;
  issuedAt: string;
  channel: string;
  patientName: string;
  relationship: string;
  dependent: boolean;
  scheduledVisitAt: string | null;
};

function nairobiToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function ageYears(dob: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const today = nairobiToday();
  let age = Number(today.slice(0, 4)) - Number(dob.slice(0, 4));
  if (today.slice(5) < dob.slice(5)) age -= 1;
  return age;
}

function slotIso(date: string, time: string): string {
  return `${date}T${time}:00+03:00`;
}

function formatVisitWhen(value: string): string {
  return new Date(value).toLocaleString("en-KE", {
    timeZone: "Africa/Nairobi",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function PayVisitPage() {
  const { profile, loading: authLoading } = useAuth();
  const [tariffs, setTariffs] = useState<VisitTariff[]>([]);
  const [tariffId, setTariffId] = useState("");
  const [relationship, setRelationship] = useState<BoothRelationship>("myself");
  const [treatedName, setTreatedName] = useState("");
  const [treatedDob, setTreatedDob] = useState("");
  const [treatedNationalId, setTreatedNationalId] = useState("");
  const [visitDate, setVisitDate] = useState(nairobiToday);
  const [visitTime, setVisitTime] = useState("09:00");
  const [phone, setPhone] = useState("");
  const [nationalId, setNationalId] = useState("");
  const [checkoutCode, setCheckoutCode] = useState("");
  const [testPayments, setTestPayments] = useState(false);
  const [configReady, setConfigReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<TicketView | null>(null);

  useEffect(() => {
    let active = true;
    void listVisitTariffs()
      .then((rows) => {
        if (!active) return;
        setTariffs(rows);
        const general = rows.find((row) => row.code === "general-consultation");
        setTariffId(general?.id ?? rows[0]?.id ?? "");
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load visit prices.");
      });
    void fetch("/api/payments/config")
      .then((response) => response.json())
      .then((body: { testPaymentsEnabled?: boolean }) => {
        if (!active) return;
        setTestPayments(body.testPaymentsEnabled === true);
        setConfigReady(true);
      })
      .catch(() => {
        if (active) setConfigReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const selected = tariffs.find((row) => row.id === tariffId) ?? null;
  const signedInPatient = profile?.role === "patient";
  const dependent = relationship !== "myself";
  const treatedAge = ageYears(treatedDob);
  const childIdOptional = dependent && treatedAge !== null && treatedAge < 18;
  const today = nairobiToday();
  const openSlots = useMemo(() => {
    if (visitDate !== today) return CLINIC_SLOTS;
    const now = new Date();
    return CLINIC_SLOTS.filter((time) => new Date(slotIso(visitDate, time)).getTime() > now.getTime());
  }, [today, visitDate]);

  useEffect(() => {
    if (openSlots.length > 0 && !openSlots.includes(visitTime)) setVisitTime(openSlots[0] ?? "");
  }, [openSlots, visitTime]);

  async function pay(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || !visitTime) return;
    setError(null);
    setBusy(true);
    try {
      const started = await beginVisitCheckout({
        tariffId: selected.id,
        phone,
        nationalId,
        relationship,
        scheduledVisitAt: slotIso(visitDate, visitTime),
        ...(checkoutCode.trim() ? { checkoutCode } : {}),
        ...(dependent
          ? {
              treatedName,
              treatedDob,
              ...(treatedNationalId.trim() ? { treatedNationalId } : {}),
            }
          : {}),
      });
      const response = await fetch("/api/payments/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId: started.paymentId, clientSecret: started.clientSecret }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        ticket?: TicketView & {
          publicCode?: string;
          amountKsh?: number;
          tariffName?: string;
          issuedAt?: string;
          scheduledVisitAt?: string | null;
        };
      };
      if (!response.ok || !body.ok || !body.ticket?.publicCode) {
        throw new Error(body.error || "Payment was not completed. No ticket was issued.");
      }
      setTicket({
        publicCode: body.ticket.publicCode,
        amountKsh: Number(body.ticket.amountKsh),
        tariffName: body.ticket.tariffName || started.tariffName,
        issuedAt: body.ticket.issuedAt,
        channel: body.ticket.channel === "walk_in" ? "walk_in" : "online",
        patientName: body.ticket.patientName || treatedName,
        relationship: body.ticket.relationship || relationship,
        dependent: body.ticket.dependent === true || dependent,
        scheduledVisitAt: body.ticket.scheduledVisitAt || slotIso(visitDate, visitTime),
      });
      setNationalId("");
      setTreatedNationalId("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment was not completed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHero
        kicker="Gura Hospital · Kenya"
        title="Pay for a visit"
        subtitle="Say who is being treated, choose the clinic, and pick the day and time you will arrive. After payment the short ticket goes straight into that clinic's queue."
      />
      <section className="mx-auto max-w-5xl px-4 py-12">
        {ticket ? (
          <div className="mx-auto max-w-xl border border-border bg-card px-6 py-10 text-center shadow-card" data-testid="online-ticket">
            <CheckCircle2 className="mx-auto size-10 text-gold" />
            <p className="mt-4 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Paid ticket</p>
            <p className="mt-2 font-mono text-4xl font-bold tracking-[0.14em] text-primary" data-testid="ticket-code">
              {ticket.publicCode}
            </p>
            <div className="mt-3 flex justify-center gap-2">
              <span className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">Online</span>
              {ticket.dependent ? (
                <span className="rounded-full border border-primary px-3 py-1 text-xs font-semibold text-primary">
                  {RELATIONSHIP_LABEL[ticket.relationship as BoothRelationship] ?? ticket.relationship}
                </span>
              ) : null}
            </div>
            <p className="mt-4 text-sm text-muted-foreground">
              You are in the waiting-bay queue. You do not need to check in at the booth. Listen for {ticket.publicCode}.
            </p>
            <dl className="mx-auto mt-6 max-w-sm space-y-2 text-left text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Who</dt>
                <dd data-testid="ticket-who">
                  {ticket.patientName || "Patient"}
                  {ticket.dependent ? ` · ${RELATIONSHIP_LABEL[ticket.relationship as BoothRelationship] ?? ticket.relationship}` : ""}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Service</dt>
                <dd data-testid="ticket-service">{ticket.tariffName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Visit</dt>
                <dd data-testid="ticket-when">{ticket.scheduledVisitAt ? formatVisitWhen(ticket.scheduledVisitAt) : "—"}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Paid</dt>
                <dd>{formatKenyanPrice(ticket.amountKsh)}</dd>
              </div>
            </dl>
            <Button type="button" variant="outlineNavy" className="mt-8" onClick={() => setTicket(null)}>
              Pay for another visit
            </Button>
          </div>
        ) : (
          <form onSubmit={(event) => void pay(event)} className="space-y-6">
            <div className="flex items-start gap-3 rounded-md border border-gold/40 bg-surface px-4 py-3 text-sm">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-gold" />
              <p>
                {configReady && testPayments
                  ? "Simulated payment. This is not M-Pesa. The test payment runs only while this server is in test mode, and it is refused in production."
                  : "M-Pesa is not connected. Simulated payment is turned off, so this page will not mark a visit as paid."}
              </p>
            </div>

            <section className="space-y-4 border border-border bg-card p-6 shadow-card">
              <h2 className="font-display text-xl text-primary">Who is paying</h2>
              {authLoading ? (
                <p className="text-sm text-muted-foreground">Checking your session…</p>
              ) : signedInPatient ? (
                <p className="text-sm text-muted-foreground">
                  Signed in as <span className="font-medium text-foreground">{profile.full_name || "patient"}</span>. Enter the
                  phone number and national ID on your hospital record. Booking for someone else does not change your chart.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  <Link to="/login" search={{ next: "/pay-visit" }} className="font-medium text-primary underline">
                    Sign in
                  </Link>{" "}
                  with the phone number registered at the hospital and your password, or with a code sent to that phone.
                  After you are signed in, confirm your national ID below. New patients are registered at the hospital first.
                </p>
              )}
              {!signedInPatient ? (
                <div className="space-y-2">
                  <Label htmlFor="checkout-code">Staff visit code, if your number changed</Label>
                  <Input
                    id="checkout-code"
                    value={checkoutCode}
                    onChange={(event) => setCheckoutCode(event.target.value)}
                    autoComplete="one-time-code"
                    placeholder="Only if reception gave you a code"
                  />
                </div>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="pay-phone">Kenyan mobile number</Label>
                  <Input
                    id="pay-phone"
                    type="tel"
                    required
                    autoComplete="tel"
                    placeholder="+254 7XX XXX XXX"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="pay-id">Your national ID number</Label>
                  <Input
                    id="pay-id"
                    required
                    inputMode="numeric"
                    autoComplete="off"
                    value={nationalId}
                    onChange={(event) => setNationalId(event.target.value)}
                  />
                </div>
              </div>
            </section>

            <section className="space-y-4 border border-border bg-card p-6 shadow-card" data-testid="pay-visit-who">
              <div>
                <h2 className="font-display text-xl text-primary">Who is being treated?</h2>
                <p className="mt-1 text-sm text-muted-foreground">The same choices as the hospital booth.</p>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {RELATIONSHIPS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`min-h-12 rounded-xl border px-3 text-sm font-semibold ${
                      relationship === item ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"
                    }`}
                    onClick={() => setRelationship(item)}
                  >
                    {RELATIONSHIP_LABEL[item]}
                  </button>
                ))}
              </div>
              {dependent ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="treated-name">Their full name</Label>
                    <Input id="treated-name" required autoComplete="name" value={treatedName} onChange={(event) => setTreatedName(event.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="treated-dob">Their date of birth</Label>
                    <Input id="treated-dob" type="date" required max={today} value={treatedDob} onChange={(event) => setTreatedDob(event.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="treated-id">Their national ID {childIdOptional ? "(optional for a child)" : ""}</Label>
                    <Input
                      id="treated-id"
                      inputMode="numeric"
                      autoComplete="off"
                      required={dependent && !childIdOptional}
                      value={treatedNationalId}
                      onChange={(event) => setTreatedNationalId(event.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">Optional under 18. This does not replace your own hospital record.</p>
                  </div>
                </div>
              ) : null}
            </section>

            <section className="space-y-4 border border-border bg-card p-6 shadow-card" data-testid="pay-visit-services">
              <ServiceChoices tariffs={tariffs} tariffId={tariffId} onSelect={setTariffId} />
            </section>

            <section className="space-y-4 border border-border bg-card p-6 shadow-card" data-testid="pay-visit-when">
              <div>
                <h2 className="font-display text-xl text-primary">When are you coming?</h2>
                <p className="mt-1 text-sm text-muted-foreground">Clinic hours are 08:00–17:00. Choose today or a later day.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-[16rem_1fr]">
                <div className="space-y-2">
                  <Label htmlFor="visit-date">Date</Label>
                  <Input id="visit-date" type="date" required min={today} value={visitDate} onChange={(event) => setVisitDate(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>Time</Label>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {openSlots.map((time) => (
                      <button
                        key={time}
                        type="button"
                        className={`h-10 rounded-md border text-sm font-semibold ${
                          visitTime === time ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"
                        }`}
                        onClick={() => setVisitTime(time)}
                      >
                        {time}
                      </button>
                    ))}
                  </div>
                  {openSlots.length === 0 ? <p className="text-sm text-muted-foreground">No clinic times are left today. Choose another date.</p> : null}
                </div>
              </div>
            </section>

            {import.meta.env.DEV ? (
              <p className="text-xs text-muted-foreground">
                Local demo: sign in as Amina Wanjiru, then use phone +254701007919 and national ID 30000001.
              </p>
            ) : null}
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <Button type="submit" variant="gold" size="pillLg" disabled={busy || !selected || !testPayments || !visitTime}>
              <Ticket className="size-4" />
              {busy ? "Confirming payment…" : selected ? `Pay ${formatKenyanPrice(selected.amount_ksh)}` : "Pay for a visit"}
            </Button>
            {!testPayments && configReady ? (
              <p className="text-sm text-muted-foreground">
                The pay button stays off until a payment provider is connected. No ticket is issued without a confirmed payment.
              </p>
            ) : null}
          </form>
        )}
      </section>
    </>
  );
}

function ServiceChoices({
  tariffs,
  tariffId,
  onSelect,
}: {
  tariffs: VisitTariff[];
  tariffId: string;
  onSelect: (id: string) => void;
}) {
  const copy = boothCopy("en");
  const general = tariffs.find((row) => row.code === "general-consultation") ?? null;
  const others = tariffs.filter((row) => row.code !== "general-consultation");
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-xl text-primary">Which service?</h2>
        <p className="mt-1 text-sm text-muted-foreground">{copy.priceNote}</p>
      </div>
      {tariffs.length === 0 ? <p className="text-sm text-muted-foreground">Loading prices…</p> : null}
      {general ? (
        <button
          type="button"
          data-testid="pay-visit-general"
          aria-pressed={tariffId === general.id}
          onClick={() => onSelect(general.id)}
          className={`flex w-full flex-col gap-3 rounded-2xl border-4 px-5 py-5 text-left sm:flex-row sm:items-center sm:justify-between ${
            tariffId === general.id ? "border-gold bg-primary text-primary-foreground" : "border-gold bg-gold/20"
          }`}
        >
          <span>
            <span className="inline-flex rounded-full bg-gold px-3 py-1 text-xs font-bold uppercase tracking-wide text-gold-foreground">
              {copy.mostCommon}
            </span>
            <span className="mt-2 block font-display text-2xl">{general.name}</span>
            <span className={`mt-1 block text-sm ${tariffId === general.id ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
              {copy.generalBlurb}
            </span>
          </span>
          <span className="text-lg font-bold">{formatKenyanPrice(general.amount_ksh)}</span>
        </button>
      ) : null}
      <h3 className="pt-1 text-base font-semibold text-primary">{copy.otherClinics}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {others.map((tariff) => {
          const selected = tariffId === tariff.id;
          return (
            <button
              key={tariff.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(tariff.id)}
              className={`flex min-h-16 items-center justify-between gap-3 rounded-xl border px-4 text-left ${
                selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"
              }`}
            >
              <span className="text-sm font-semibold">{tariff.name}</span>
              <span className="shrink-0 text-xs font-semibold">{formatKenyanPrice(tariff.amount_ksh)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
