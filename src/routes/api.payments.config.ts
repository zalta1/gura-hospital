import { createFileRoute } from "@tanstack/react-router";
import { paymentConfig } from "@/lib/payments/settle.server";

export const Route = createFileRoute("/api/payments/config")({
  server: {
    handlers: {
      GET: () => Response.json(paymentConfig()),
    },
  },
});
