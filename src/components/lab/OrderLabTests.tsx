import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { beginLabPayment, confirmLabCheckout, createLabOrder, listLabCatalog, type LabCheckout } from "@/lib/lab/api";
import { formatKenyanPrice } from "@/lib/payments/money";

type Props = {
  ticketId: string;
  ticketCode?: string;
};

export function OrderLabTests({ ticketId, ticketCode }: Props) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [priority, setPriority] = useState<"routine" | "urgent">("routine");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<LabCheckout | null>(null);
  const [paid, setPaid] = useState(false);
  const { data: catalog } = useQuery({
    queryKey: ["lab-catalog"],
    queryFn: listLabCatalog,
    enabled: open,
  });
  const { data: config } = useQuery({
    queryKey: ["payment-config"],
    queryFn: async () => {
      const response = await fetch("/api/payments/config");
      return (await response.json()) as { testPaymentsEnabled?: boolean; paybillNumber?: string };
    },
    enabled: open,
  });

  const tests = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (catalog ?? []).filter((test) => !needle || test.name.toLowerCase().includes(needle) || test.code.includes(needle));
  }, [catalog, query]);
  const total = (catalog ?? []).filter((test) => selected.includes(test.id)).reduce((sum, test) => sum + test.priceKsh, 0);

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function done() {
    setBusy(true);
    setError(null);
    try {
      const started = await createLabOrder({ ticketId, testIds: selected, priority, clinicalNote: note });
      setCheckout(started);
      setPaid(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The laboratory order could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmPrompt() {
    if (!checkout?.paymentId || !checkout.clientSecret) return;
    setBusy(true);
    setError(null);
    try {
      await confirmLabCheckout(checkout);
      setPaid(true);
      await queryClient.invalidateQueries({ queryKey: ["paid-ticket-queue"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment could not be confirmed.");
    } finally {
      setBusy(false);
    }
  }

  async function resend(channel: "doctor_prompt" | "paybill") {
    if (!checkout?.orderId) return;
    setBusy(true);
    setError(null);
    try {
      setCheckout(await beginLabPayment(checkout.orderId, channel));
      setPaid(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment could not be started.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full" data-testid="order-lab-tests">
      <Button type="button" variant="outlineNavy" data-testid="order-lab-tests-open" onClick={() => setOpen((current) => !current)}>
        {open ? "Hide lab tests" : "Order lab tests"}
      </Button>
      {open ? (
        <div className="mt-3 space-y-3 rounded-md border border-border bg-surface p-3">
          <div>
            <p className="text-sm font-medium text-primary">Order lab tests{ticketCode ? ` · ${ticketCode}` : ""}</p>
            <p className="text-xs text-muted-foreground">Prices are in Kenyan shillings and GR. 1 GR = 50 KSh. This stays on the same visit ticket.</p>
          </div>
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search the catalog" data-testid="lab-test-search" autoComplete="off" />
          <div className="max-h-64 space-y-1 overflow-auto rounded-md border border-border bg-card p-2" data-testid="lab-test-list">
            {tests.map((test) => (
              <label key={test.id} className="flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 hover:bg-surface">
                <input type="checkbox" className="mt-1" checked={selected.includes(test.id)} onChange={() => toggle(test.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm">{test.name}</span>
                  <span className="block text-xs text-muted-foreground">{formatKenyanPrice(test.priceKsh)}</span>
                  {test.caution ? <span className="mt-1 block text-xs text-amber-800">{test.caution}</span> : null}
                </span>
              </label>
            ))}
            {tests.length === 0 ? <p className="px-2 py-3 text-sm text-muted-foreground">No tests match that search.</p> : null}
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name={`priority-${ticketId}`} checked={priority === "routine"} onChange={() => setPriority("routine")} />
              Routine
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name={`priority-${ticketId}`} checked={priority === "urgent"} onChange={() => setPriority("urgent")} />
              Urgent / STAT
            </label>
            <span className="ml-auto font-medium">{selected.length > 0 ? formatKenyanPrice(total) : "No tests selected"}</span>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`lab-note-${ticketId}`}>Clinical note (optional)</Label>
            <Textarea id={`lab-note-${ticketId}`} value={note} onChange={(event) => setNote(event.target.value)} placeholder="For the chart. Laboratory staff do not see this note." />
          </div>
          <Button type="button" variant="gold" data-testid="order-lab-done" disabled={busy || selected.length === 0} onClick={() => void done()}>
            {busy ? "Saving…" : "Done"}
          </Button>
          {checkout ? (
            <div className="space-y-2 rounded-md border border-gold bg-card p-3 text-sm" data-testid="lab-payment-prompt">
              <p className="font-medium text-primary">
                {paid ? "Paid. The laboratory can see this order now." : `Payment prompt for ${formatKenyanPrice(checkout.amountKsh)}.`}
              </p>
              {!paid ? (
                <>
                  <p>
                    M-Pesa prompt {checkout.phone ? `to ${checkout.phone}` : "could not be sent — no mobile number is on the chart"}. If it is missed, the order stays unpaid until the patient portal, reception, or Paybill {config?.paybillNumber || checkout.paybill} account <span className="font-mono">{checkout.accountReference}</span>.
                  </p>
                  {config?.testPaymentsEnabled && checkout.clientSecret ? (
                    <Button type="button" size="sm" data-testid="confirm-lab-prompt" disabled={busy} onClick={() => void confirmPrompt()}>
                      Confirm test payment
                    </Button>
                  ) : null}
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void resend("doctor_prompt")}>
                    Send prompt again
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
