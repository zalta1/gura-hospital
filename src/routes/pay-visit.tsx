import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CheckCircle2, ShieldCheck, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHero } from "@/components/site/PageHero";
import { useAuth } from "@/lib/portal/auth";
import { beginVisitCheckout, listVisitTariffs, type VisitTariff } from "@/lib/payments/checkout";
import { formatKenyanPrice, formatKenyanShillings, formatGuraCredits } from "@/lib/payments/money";

export const Route = createFileRoute("/pay-visit")({
  head: () => ({
    meta: [
      { title: "Pay for a visit | Gura Hospital" },
      {
        name: "description",
        content: "Pay for a visit online. The ticket enters the waiting-bay queue, so you do not check in at the booth.",
      },
    ],
  }),
  component: PayVisitPage,
});

type TicketView = {
  publicCode: string;
  amountKsh: number;
  tariffName: string;
  issuedAt: string;
  channel: string;
  patientName: string;
};

function PayVisitPage() {
  const { profile, loading: authLoading } = useAuth();
  const [tariffs, setTariffs] = useState<VisitTariff[]>([]);
  const [tariffId, setTariffId] = useState("");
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
        setTariffId(rows[0]?.id ?? "");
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

  async function pay(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setError(null);
    setBusy(true);
    try {
      const started = await beginVisitCheckout({
        tariffId: selected.id,
        phone,
        nationalId,
        ...(checkoutCode.trim() ? { checkoutCode } : {}),
      });
      const response = await fetch("/api/payments/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId: started.paymentId, clientSecret: started.clientSecret }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        ticket?: TicketView & { publicCode?: string; amountKsh?: number; tariffName?: string; issuedAt?: string };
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
        patientName: body.ticket.patientName || "",
      });
      setNationalId("");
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
        subtitle="Sign in with your hospital account, or enter a one-time code from reception. After payment your short ticket goes straight into the waiting-bay queue. You do not need to check in at the booth."
      />
      <section className="mx-auto max-w-3xl px-4 py-12">
        {ticket ? (
          <div className="border border-border bg-card px-6 py-10 text-center shadow-card">
            <CheckCircle2 className="mx-auto size-10 text-gold" />
            <p className="mt-4 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Paid ticket</p>
            <p className="mt-2 font-mono text-4xl font-bold tracking-[0.14em] text-primary" data-testid="ticket-code">
              {ticket.publicCode}
            </p>
            <p className="mt-3">
              <span className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">Online</span>
            </p>
            <p className="mt-4 text-sm text-muted-foreground">
              You are in the waiting-bay queue for {ticket.tariffName}. You do not need to check in at the booth. Listen for {ticket.publicCode}.
              {ticket.patientName ? ` This ticket is for ${ticket.patientName}.` : ""}
            </p>
            <dl className="mx-auto mt-6 max-w-sm space-y-2 text-left text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Visit</dt>
                <dd>{ticket.tariffName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Paid</dt>
                <dd>{formatKenyanPrice(ticket.amountKsh)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Issued</dt>
                <dd>
                  {new Date(ticket.issuedAt).toLocaleString("en-KE", {
                    timeZone: "Africa/Nairobi",
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </dd>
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
                  phone number and national ID on your hospital record.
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
                  <Label htmlFor="pay-id">National ID number</Label>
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

            <section className="space-y-3 border border-border bg-card p-6 shadow-card">
              <h2 className="font-display text-xl text-primary">Visit</h2>
              <p className="text-xs text-muted-foreground">Prices are in Kenyan shillings and Gura credits. 1 GR = 50 KSh.</p>
              {tariffs.length === 0 ? <p className="text-sm text-muted-foreground">Loading prices…</p> : null}
              <div className="space-y-2">
                {tariffs.map((tariff) => (
                  <label
                    key={tariff.id}
                    className={`flex cursor-pointer items-start justify-between gap-4 rounded-md border px-4 py-3 ${
                      tariffId === tariff.id ? "border-primary bg-surface" : "border-border"
                    }`}
                  >
                    <span className="flex items-start gap-3">
                      <input
                        type="radio"
                        name="tariff"
                        className="mt-1"
                        checked={tariffId === tariff.id}
                        onChange={() => setTariffId(tariff.id)}
                      />
                      <span>
                        <span className="block font-medium">{tariff.name}</span>
                        <span className="block text-sm text-muted-foreground">{tariff.description}</span>
                      </span>
                    </span>
                    <span className="text-right text-sm">
                      <span className="block font-medium">{formatKenyanShillings(tariff.amount_ksh)}</span>
                      <span className="block text-muted-foreground">{formatGuraCredits(tariff.amount_ksh)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </section>

            {import.meta.env.DEV ? (
              <p className="text-xs text-muted-foreground">
                Local demo: sign in as Amina Wanjiru, then use phone +254701007919 and national ID 30000001.
              </p>
            ) : null}
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <Button type="submit" variant="gold" size="pillLg" disabled={busy || !selected || !testPayments}>
              <Ticket className="size-4" />
              {busy
                ? "Confirming payment…"
                : selected
                  ? `Pay ${formatKenyanPrice(selected.amount_ksh)}`
                  : "Pay for a visit"}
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
