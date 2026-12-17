import type { SupabaseClient } from "@supabase/supabase-js";
import { sendTwilioActivationSms } from "@/lib/sms/twilio";

function twilioReady(): boolean {
  return Boolean(
    process.env["TWILIO_ACCOUNT_SID"]?.trim() &&
      process.env["TWILIO_AUTH_TOKEN"]?.trim() &&
      process.env["TWILIO_FROM_NUMBER"]?.trim(),
  );
}

/**
 * Sends queued ticket SMS jobs. Twilio is used when its credentials are set.
 * Otherwise the message is written to the local simulator inbox.
 */
export async function dispatchPendingTicketSms(db: SupabaseClient): Promise<number> {
  const { data, error } = await db
    .from("ticket_sms_jobs")
    .select("id, phone, body")
    .is("sent_at", null)
    .order("created_at", { ascending: true })
    .limit(20);
  if (error || !data) return 0;

  let sent = 0;
  for (const job of data) {
    const id = String(job.id);
    const phone = String(job.phone);
    const body = String(job.body);
    try {
      if (twilioReady()) {
        await sendTwilioActivationSms(phone, body);
        await db.rpc("note_ticket_sms", { p_job_id: id, p_delivery: "twilio" });
      } else {
        const inserted = await db.from("simulator_sms_outbox").insert({ phone, body });
        if (inserted.error) throw new Error(inserted.error.message);
        await db.rpc("note_ticket_sms", { p_job_id: id, p_delivery: "simulator" });
      }
      sent += 1;
    } catch {
      await db.rpc("note_ticket_sms", { p_job_id: id, p_delivery: "failed" });
    }
  }
  return sent;
}
