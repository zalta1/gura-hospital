import { randomUUID } from "node:crypto";

export type PaymentProviderId = "test" | "mpesa";

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  confirm(): Promise<{ providerReference: string }>;
}

export class PaymentUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentUnavailableError";
  }
}

/**
 * Simulated payments run only when an operator sets GURA_PAYMENT_MODE=test
 * and the process is not a production build. Unset, or NODE_ENV=production,
 * never marks a visit paid.
 */
export function testPaymentsEnabled(): boolean {
  return process.env["GURA_PAYMENT_MODE"] === "test" && process.env["NODE_ENV"] !== "production";
}

export function mpesaConfigured(): boolean {
  return false;
}

export class TestPaymentProvider implements PaymentProvider {
  readonly id = "test" as const;

  async confirm(): Promise<{ providerReference: string }> {
    if (!testPaymentsEnabled()) {
      throw new PaymentUnavailableError(
        "Simulated payment is turned off. It cannot mark a visit paid unless the server is explicitly in test mode, and it does not run in production.",
      );
    }
    return { providerReference: `TEST-${randomUUID()}` };
  }
}

export class MpesaPaymentProvider implements PaymentProvider {
  readonly id = "mpesa" as const;

  async confirm(): Promise<{ providerReference: string }> {
    throw new PaymentUnavailableError("M-Pesa is not configured. No live credentials are available.");
  }
}

export function paymentProvider(id: PaymentProviderId): PaymentProvider {
  if (id === "mpesa") return new MpesaPaymentProvider();
  return new TestPaymentProvider();
}
