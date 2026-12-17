import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHero } from "@/components/site/PageHero";
import { beginLabPayment, confirmLabCheckout, confirmPaybill, staffLabOrders, type LabCheckout, type StaffLabOrder } from "@/lib/lab/api";
import { formatKenyanPrice } from "@/lib/payments/money";
import { requirePortalRoles } from "@/lib/portal/portal-guard";

export const Route = createFileRoute("/staff/lab-payments")({
  beforeLoad: () => requirePortalRoles(["staff", "admin"]),
  head: () => ({ meta: [{ title: "Laboratory payments | Gura Hospital" }] }),
  component: StaffLabPayments,
});

function StaffLabPayments() {
  const [code, setCode] = useState("");
  const [orders, setOrders] = useState<StaffLabOrder[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<LabCheckout | null>(null);
  const [testMode, setTestMode] = useState(false);
  const [paybill, setPaybill] = useState("247247");

  async function search(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const config = await fetch("/api/payments/config").then((response) => response.json() as Promise<{ testPaymentsEnabled?: boolean; paybillNumber?: string }>);
      setTestMode(Boolean(config.testPaymentsEnabled));
      if (config.paybillNumber) setPaybill(config.paybillNumber);
      setOrders(await staffLabOrders(code));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not look up that ticket.");
    }
  }

  async function prompt(order: StaffLabOrder) {
    setError(null);
    try {
      const started = await beginLabPayment(order.id, "reception");
      setCheckout(started);
      setMessage(`Payment prompt started for ${order.ticketCode}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment could not be started.");
    }
  }

  return (
    <>
      <PageHero title="Laboratory payments" subtitle="Reception can send a payment prompt or confirm a Paybill payment for an unpaid laboratory order. Cash is not accepted." kicker="Reception" />
      <section className="mx-auto max-w-3xl space-y-6 px-4 py-12" data-testid="reception-lab-payments">
        <p className="text-sm"><Link to="/staff/reviews" className="text-primary underline">Back to staff review</Link></p>
        <form className="flex flex-wrap gap-2" onSubmit={(event) => void search(event)}>
          <Input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="Ticket, for example RA-001" data-testid="reception-ticket" className="max-w-xs" />
          <Button type="submit">Find order</Button>
        </form>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {message ? <p className="text-sm text-primary">{message}</p> : null}
        {orders.map((order) => (
          <article key={order.id} className="space-y-2 rounded-lg border border-border bg-card p-4">
            <p className="font-mono text-xl text-primary">{order.ticketCode}</p>
            <p>{order.patientName}</p>
            <p className="text-sm text-muted-foreground">{order.tests.join(", ")} · {formatKenyanPrice(order.amountKsh)} · {order.status.replaceAll("_", " ")}</p>
            {order.canPay ? (
              <div className="space-y-2">
                <p className="text-sm">Paybill <span className="font-semibold">{paybill}</span> · Account <span className="font-mono">{order.accountReference}</span></p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={() => void prompt(order)}>Send payment prompt</Button>
                  {testMode ? (
                    <Button type="button" size="sm" variant="outlineNavy" data-testid="reception-paybill" onClick={() => void confirmPaybill(order.id).then(() => setMessage("Paybill test payment recorded.")).catch((err: unknown) => setError(err instanceof Error ? err.message : "Paybill payment could not be confirmed."))}>
                      Confirm Paybill (test)
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : <p className="text-sm">This order is already paid.</p>}
          </article>
        ))}
        {checkout && testMode && checkout.clientSecret ? (
          <Button type="button" data-testid="reception-confirm-prompt" onClick={() => void confirmLabCheckout(checkout).then(() => setMessage("Test payment confirmed. The laboratory can see the order.")).catch((err: unknown) => setError(err instanceof Error ? err.message : "Payment could not be confirmed."))}>
            Confirm test prompt
          </Button>
        ) : null}
      </section>
    </>
  );
}
