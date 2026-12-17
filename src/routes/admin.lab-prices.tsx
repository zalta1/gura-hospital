import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminLabPriceList, adminSaveLabTest, type AdminLabTest } from "@/lib/lab/api";
import { formatKenyanPrice } from "@/lib/payments/money";

export const Route = createFileRoute("/admin/lab-prices")({
  head: () => ({ meta: [{ title: "Lab price list | Gura Hospital" }] }),
  component: LabPricesPage,
});

function LabPricesPage() {
  const queryClient = useQueryClient();
  const { data, error, isLoading } = useQuery({ queryKey: ["admin-lab-prices"], queryFn: adminLabPriceList });
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [draft, setDraft] = useState({ code: "", name: "", price: "500", unit: "", range: "", caution: "" });

  const save = useMutation({
    mutationFn: adminSaveLabTest,
    onSuccess: async () => {
      setMessage("Price list saved.");
      setFormError(null);
      setPassword("");
      await queryClient.invalidateQueries({ queryKey: ["admin-lab-prices"] });
    },
    onError: (err: unknown) => {
      setMessage(null);
      setFormError(err instanceof Error ? err.message : "The price list could not be saved.");
    },
  });

  function saveRow(test: AdminLabTest, price: number, active: boolean) {
    save.mutate({
      id: test.id,
      code: test.code,
      name: test.name,
      priceKsh: price,
      active,
      caution: test.caution ?? "",
      unit: test.unit ?? "",
      referenceRange: test.referenceRange ?? "",
      password,
    });
  }

  return (
    <div className="space-y-6" data-testid="admin-lab-prices">
      <div>
        <p className="eyebrow">Catalog</p>
        <h1 className="mt-1 text-2xl text-primary">Laboratory price list</h1>
        <p className="mt-1 text-sm text-muted-foreground">Administrators can change tests and prices. Results, diagnoses, notes, and vitals stay hidden. Saving asks for your password again.</p>
      </div>
      {data?.counts ? (
        <dl className="grid gap-3 sm:grid-cols-3" data-testid="lab-ops-counts">
          <Count label="Awaiting payment" value={data.counts["awaitingPayment"]} />
          <Count label="In the laboratory" value={data.counts["inLab"]} />
          <Count label="Paid amount (KSh)" value={data.counts["amountPaidKsh"]} />
        </dl>
      ) : null}
      <div className="max-w-sm space-y-1">
        <Label htmlFor="admin-password">Password</Label>
        <Input id="admin-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} data-testid="admin-password" />
      </div>
      {error ? <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load the price list."}</p> : null}
      {formError ? <p className="text-sm text-destructive">{formError}</p> : null}
      {message ? <p className="text-sm text-primary">{message}</p> : null}
      {isLoading ? <p className="text-sm text-muted-foreground">Loading tests…</p> : null}
      <div className="space-y-3">
        {(data?.tests ?? []).map((test) => (
          <PriceRow key={test.id} test={test} disabled={save.isPending || password.length === 0} onSave={saveRow} />
        ))}
      </div>
      <form
        className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({
            id: null,
            code: draft.code,
            name: draft.name,
            priceKsh: Number(draft.price),
            active: true,
            caution: draft.caution,
            unit: draft.unit,
            referenceRange: draft.range,
            password,
          });
        }}
      >
        <h2 className="sm:col-span-2 text-lg text-primary">Add a test</h2>
        <Input value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value })} placeholder="Code" required />
        <Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Name" required />
        <Input value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} placeholder="Price in KSh" inputMode="numeric" required />
        <Input value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value })} placeholder="Unit" />
        <Input className="sm:col-span-2" value={draft.caution} onChange={(event) => setDraft({ ...draft, caution: event.target.value })} placeholder="Caution note, if the test needs one" />
        <Button type="submit" disabled={save.isPending || password.length === 0}>Add test</Button>
      </form>
    </div>
  );
}

function Count({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl text-primary">{value ?? 0}</dd>
    </div>
  );
}

function PriceRow({
  test,
  disabled,
  onSave,
}: {
  test: AdminLabTest;
  disabled: boolean;
  onSave: (test: AdminLabTest, price: number, active: boolean) => void;
}) {
  const [price, setPrice] = useState(String(test.priceKsh));
  const [active, setActive] = useState(test.active);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3">
      <div className="min-w-48 flex-1">
        <p className="font-medium">{test.name}</p>
        <p className="text-xs text-muted-foreground">{test.code} · {formatKenyanPrice(test.priceKsh)}</p>
      </div>
      <Input className="w-32" inputMode="numeric" value={price} onChange={(event) => setPrice(event.target.value)} aria-label={`${test.name} price`} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
        Active
      </label>
      <Button type="button" size="sm" disabled={disabled} data-testid={`save-price-${test.code}`} onClick={() => onSave(test, Number(price), active)}>
        Save
      </Button>
    </div>
  );
}
