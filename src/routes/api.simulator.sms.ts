import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";

function localSimulatorRequest(request: Request): boolean {
  if (process.env["NODE_ENV"] === "production") return false;
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

async function listSms({ request }: { request: Request }) {
  if (!localSimulatorRequest(request)) {
    return Response.json({ ok: false, error: "The phone simulator inbox is only available on the local dev server." }, { status: 404 });
  }
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"] || "";
  if (!url || !key) return Response.json({ messages: [] });
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db
    .from("simulator_sms_outbox")
    .select("id, phone, body, created_at")
    .is("delivered_at", null)
    .gte("created_at", new Date(Date.now() - 10 * 60 * 1000).toISOString())
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) return Response.json({ messages: [] });
  const messages = data ?? [];
  if (messages.length > 0) {
    await db
      .from("simulator_sms_outbox")
      .update({ delivered_at: new Date().toISOString() })
      .in("id", messages.map((row) => row.id as string));
  }
  return Response.json({
    messages: messages.map((row) => ({
      id: row.id,
      phone: row.phone,
      body: row.body,
      at: row.created_at,
    })),
  });
}

export const Route = createFileRoute("/api/simulator/sms")({
  server: { handlers: { GET: listSms } },
});
