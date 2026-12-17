import { createFileRoute } from "@tanstack/react-router";
import { dispatchLabSms } from "@/lib/lab/payments.server";
import { authorizeSignedInRequest } from "@/lib/api-auth";

async function post({ request }: { request: Request }) {
  const auth = await authorizeSignedInRequest(request);
  if (!auth.authorized || auth.role !== "doctor") {
    return Response.json({ ok: false, error: "Only a doctor can send the results message." }, { status: 403 });
  }
  await dispatchLabSms();
  return Response.json({ ok: true });
}

export const Route = createFileRoute("/api/lab/notify")({
  server: { handlers: { POST: post } },
});
