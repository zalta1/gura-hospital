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

const MPESA_ENV_NAMES = [
  "MPESA_CONSUMER_KEY",
  "MPESA_CONSUMER_SECRET",
  "MPESA_SHORTCODE",
  "MPESA_PASSKEY",
  "MPESA_CALLBACK_URL",
] as const;

/** True only when every Daraja STK credential is present. No live call is made from this check. */
export function mpesaConfigured(): boolean {
  return MPESA_ENV_NAMES.every((name) => Boolean(process.env[name]?.trim()));
}

function mpesaEnv(name: (typeof MPESA_ENV_NAMES)[number]): string {
  const value = process.env[name]?.trim() ?? "";
  if (!value) {
    throw new PaymentUnavailableError("M-Pesa is not configured. No live credentials are available.");
  }
  return value;
}

/** Nairobi timestamp YYYYMMDDHHmmss, which is what the Daraja password uses. */
export function mpesaTimestamp(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}${pick("month")}${pick("day")}${pick("hour")}${pick("minute")}${pick("second")}`;
}

export function mpesaPassword(shortcode: string, passkey: string, timestamp: string): string {
  return Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");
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
    if (!mpesaConfigured()) {
      throw new PaymentUnavailableError("M-Pesa is not configured. No live credentials are available.");
    }
    throw new PaymentUnavailableError(
      "M-Pesa STK push settles only after Safaricom confirms the callback. It cannot be marked paid from the browser.",
    );
  }

  /**
   * Starts a CustomerPayBillOnline STK push. The ticket is not issued here.
   * Settlement stays in the database function after a verified callback.
   */
  async initiateStkPush(input: {
    phone: string;
    amountKsh: number;
    accountReference: string;
    transactionDesc?: string;
  }): Promise<{ checkoutRequestId: string }> {
    const consumerKey = mpesaEnv("MPESA_CONSUMER_KEY");
    const consumerSecret = mpesaEnv("MPESA_CONSUMER_SECRET");
    const shortcode = mpesaEnv("MPESA_SHORTCODE");
    const passkey = mpesaEnv("MPESA_PASSKEY");
    const callbackUrl = mpesaEnv("MPESA_CALLBACK_URL");
    const phone = input.phone.replace(/^\+/, "");
    if (!/^254[17]\d{8}$/.test(phone)) {
      throw new PaymentUnavailableError("M-Pesa needs the Kenyan mobile number on the visit.");
    }
    if (!Number.isInteger(input.amountKsh) || input.amountKsh <= 0) {
      throw new PaymentUnavailableError("M-Pesa needs a whole shilling amount.");
    }

    const base = process.env["MPESA_ENV"] === "production"
      ? "https://api.safaricom.co.ke"
      : "https://sandbox.safaricom.co.ke";
    const basic = Buffer.from(`${consumerKey}:${consumerSecret}`).toString("base64");
    const tokenResponse = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, {
      headers: { Authorization: `Basic ${basic}` },
    });
    const tokenBody = (await tokenResponse.json().catch(() => ({}))) as { access_token?: string };
    if (!tokenResponse.ok || !tokenBody.access_token) {
      throw new PaymentUnavailableError("M-Pesa did not issue an access token.");
    }

    const timestamp = mpesaTimestamp();
    const stkResponse = await fetch(`${base}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenBody.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        BusinessShortCode: shortcode,
        Password: mpesaPassword(shortcode, passkey, timestamp),
        Timestamp: timestamp,
        TransactionType: "CustomerPayBillOnline",
        Amount: input.amountKsh,
        PartyA: phone,
        PartyB: shortcode,
        PhoneNumber: phone,
        CallBackURL: callbackUrl,
        AccountReference: input.accountReference.slice(0, 12),
        TransactionDesc: input.transactionDesc?.slice(0, 13) || "Gura Hospital visit",
      }),
    });
    const stkBody = (await stkResponse.json().catch(() => ({}))) as {
      CheckoutRequestID?: string;
      ResponseCode?: string;
      errorMessage?: string;
    };
    if (!stkResponse.ok || stkBody.ResponseCode !== "0" || !stkBody.CheckoutRequestID) {
      throw new PaymentUnavailableError(stkBody.errorMessage || "M-Pesa did not start the STK push.");
    }
    return { checkoutRequestId: stkBody.CheckoutRequestID };
  }
}

export function paymentProvider(id: PaymentProviderId): PaymentProvider {
  if (id === "mpesa") return new MpesaPaymentProvider();
  return new TestPaymentProvider();
}
