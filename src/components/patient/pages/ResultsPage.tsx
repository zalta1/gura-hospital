import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageGate, EmptyState, StatusChip } from "@/components/patient/ui";
import { useSnapshot } from "@/components/patient/PatientPortalProvider";
import { Button } from "@/components/ui/button";
import { beginLabPayment, confirmLabCheckout, confirmPaybill, patientLabPortal, type PatientLabOrder } from "@/lib/lab/api";
import { downloadLabReport } from "@/lib/lab/report";
import { downloadDemoPdf } from "@/lib/patient-portal/files";
import { formatKenyanPrice } from "@/lib/payments/money";
import { formatDate } from "@/lib/portal/format";

export function ResultsPage() {
  return (
    <PageGate>
      <ResultsBody />
    </PageGate>
  );
}

function ResultsBody() {
  const snapshot = useSnapshot();
  const queryClient = useQueryClient();
  const [openOrder, setOpenOrder] = useState<PatientLabOrder | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const labs = useQuery({ queryKey: ["patient-lab-portal"], queryFn: patientLabPortal });
  const config = useQuery({
    queryKey: ["payment-config"],
    queryFn: async () => {
      const response = await fetch("/api/payments/config");
      return (await response.json()) as { testPaymentsEnabled?: boolean; paybillNumber?: string };
    },
  });

  const pay = useMutation({
    mutationFn: async (order: PatientLabOrder) => {
      const started = await beginLabPayment(order.id, "patient_portal");
      if (config.data?.testPaymentsEnabled && started.clientSecret) {
        await confirmLabCheckout(started);
      }
      return started;
    },
    onSuccess: async () => {
      setPayError(null);
      await queryClient.invalidateQueries({ queryKey: ["patient-lab-portal"] });
    },
    onError: (err: unknown) => setPayError(err instanceof Error ? err.message : "Payment could not be started."),
  });

  const orders = labs.data?.orders ?? [];
  const outstanding = labs.data?.outstandingKsh ?? 0;
  const paybill = config.data?.paybillNumber || labs.data?.paybill || "247247";

  return (
    <div className="space-y-6">
      <section className="border border-border bg-card shadow-card" data-testid="patient-lab-results">
        <div className="bg-primary px-4 py-2 text-primary-foreground">
          <h2 className="nav-label">Lab results</h2>
        </div>
        {outstanding > 0 ? (
          <div className="border-b border-border bg-surface px-4 py-3" data-testid="lab-outstanding">
            <p className="text-sm font-medium text-primary">Outstanding balance {formatKenyanPrice(outstanding)}</p>
            <p className="text-xs text-muted-foreground">Unpaid laboratory orders stay here until they are paid. The laboratory does not see them yet.</p>
          </div>
        ) : null}
        {labs.isLoading ? <p className="px-4 py-6 text-sm text-muted-foreground">Loading laboratory updates…</p> : null}
        {labs.error ? <p className="px-4 py-6 text-sm text-destructive">{labs.error instanceof Error ? labs.error.message : "Could not load laboratory updates."}</p> : null}
        {!labs.isLoading && orders.length === 0 ? (
          <EmptyState title="No laboratory orders" body="Orders from your visit appear here. Results show after your doctor releases them." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Ticket</th>
                  <th className="px-4 py-2 font-medium">Tests</th>
                  <th className="px-4 py-2 font-medium">Ordered</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Balance</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id} className="border-t border-border">
                    <td className="px-4 py-3 font-mono">{order.ticketCode}</td>
                    <td className="px-4 py-3">
                      <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => setOpenOrder(order)}>
                        {order.tests.join(", ")}
                      </button>
                    </td>
                    <td className="px-4 py-3">{formatDate(order.orderedAt)}</td>
                    <td className="px-4 py-3">
                      <StatusChip value={order.released ? "released" : "pending_review"} label={order.statusLabel} />
                    </td>
                    <td className="px-4 py-3">
                      {order.canPay ? (
                        <Button type="button" size="sm" data-testid="patient-pay-lab" disabled={pay.isPending} onClick={() => pay.mutate(order)}>
                          Pay {formatKenyanPrice(order.amountKsh)}
                        </Button>
                      ) : (
                        <span className="text-muted-foreground">Paid</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {payError ? <p className="px-4 py-3 text-sm text-destructive">{payError}</p> : null}
      </section>

      <section className="border border-border bg-card shadow-card">
        <div className="bg-primary px-4 py-2 text-primary-foreground">
          <h2 className="nav-label">Imaging</h2>
        </div>
        {snapshot.imaging.length === 0 ? (
          <EmptyState title="No imaging studies" body="X-ray, ultrasound, and other imaging are not part of this visit yet." />
        ) : (
          <ul className="divide-y divide-border">
            {snapshot.imaging.map((study) => (
              <li key={study.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-4">
                <div>
                  <p className="font-medium text-primary">{study.name}</p>
                  <p className="text-sm text-muted-foreground">{formatDate(study.date)} · {study.facility}</p>
                </div>
                <Button type="button" size="sm" variant="outlineNavy" onClick={() => downloadDemoPdf(study.name, study.name, [study.date, study.facility, study.summary])}>
                  Report available
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {openOrder ? (
        <LabDetail
          order={openOrder}
          patientName={snapshot.patient.fullName}
          paybill={paybill}
          testMode={Boolean(config.data?.testPaymentsEnabled)}
          onClose={() => setOpenOrder(null)}
          onPaid={async () => {
            await queryClient.invalidateQueries({ queryKey: ["patient-lab-portal"] });
            setOpenOrder(null);
          }}
        />
      ) : null}
    </div>
  );
}

function LabDetail({
  order,
  patientName,
  paybill,
  testMode,
  onClose,
  onPaid,
}: {
  order: PatientLabOrder;
  patientName: string;
  paybill: string;
  testMode: boolean;
  onClose: () => void;
  onPaid: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="border border-border bg-card p-4 shadow-card" data-testid="patient-lab-detail">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl text-primary">{order.ticketCode}</h3>
          <p className="text-sm text-muted-foreground">{order.statusLabel} · {order.doctorName}</p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </div>
      {order.released && order.results ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm" data-testid="doctor-plain-note">{order.conclusion}</p>
          <ul className="space-y-2">
            {order.results.map((result) => (
              <li key={result.name} className="border border-border px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">{result.name}</p>
                  <StatusChip value={result.flag === "normal" ? "normal" : "abnormal"} label={result.flag} />
                </div>
                <p className="text-muted-foreground">
                  {result.value}
                  {result.unit ? ` ${result.unit}` : ""} · range {result.referenceRange || "—"}
                </p>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            data-testid="download-lab-report"
            onClick={() => downloadLabReport({
              ticketCode: order.ticketCode,
              patientName,
              doctorName: order.doctorName,
              conclusion: order.conclusion ?? "",
              results: order.results?.map((result) => ({
                name: result.name,
                value: result.value,
                unit: result.unit ?? "",
                range: result.referenceRange ?? "",
                flag: result.flag,
              })) ?? [],
            })}
          >
            Download
          </Button>
        </div>
      ) : (
        <div className="mt-4 space-y-3 text-sm">
          <p data-testid="lab-status-only">{order.statusLabel}. Result values stay hidden until your doctor releases them.</p>
          {order.canPay ? (
            <div className="space-y-2 rounded-md border border-border bg-surface p-3" data-testid="paybill-instructions">
              <p>Paybill <span className="font-semibold">{paybill}</span></p>
              <p>Account / ticket <span className="font-mono">{order.accountReference}</span></p>
              <p>Amount {formatKenyanPrice(order.amountKsh)}. Cash is not accepted.</p>
              {testMode ? (
                <Button type="button" size="sm" data-testid="patient-paybill" onClick={() => void confirmPaybill(order.id).then(onPaid).catch((err: unknown) => setError(err instanceof Error ? err.message : "Paybill payment could not be confirmed."))}>
                  Confirm Paybill payment (test)
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      {error ? <p className="mt-2 text-sm text-destructive">{error}</p> : null}
    </section>
  );
}
