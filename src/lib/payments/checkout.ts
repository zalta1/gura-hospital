import { supabase } from "@/integrations/supabase/client";

export type VisitTariff = {
  id: string;
  code: string;
  name: string;
  description: string;
  amount_ksh: number;
  department_code: string | null;
  department_name: string | null;
  sort_order: number;
};

export type StartedCheckout = {
  paymentId: string;
  clientSecret: string;
  amountKsh: number;
  tariffName: string;
};

export async function listVisitTariffs(): Promise<VisitTariff[]> {
  const { data, error } = await supabase
    .from("visit_tariffs")
    .select("id, code, name, description, amount_ksh, department_code, department_name, sort_order")
    .eq("active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as VisitTariff[];
}

export async function beginVisitCheckout(input: {
  tariffId: string;
  phone: string;
  nationalId: string;
  checkoutCode?: string;
  relationship?: string;
  treatedName?: string;
  treatedDob?: string;
  treatedNationalId?: string;
  scheduledVisitAt?: string;
}): Promise<StartedCheckout> {
  const { data, error } = await supabase.rpc("begin_visit_checkout", {
    p_tariff_id: input.tariffId,
    p_phone: input.phone,
    p_national_id: input.nationalId,
    p_checkout_code: input.checkoutCode?.trim() ? input.checkoutCode.trim() : null,
    p_relationship: input.relationship ?? "myself",
    p_treated_name: input.treatedName?.trim() ? input.treatedName.trim() : null,
    p_treated_dob: input.treatedDob?.trim() ? input.treatedDob.trim() : null,
    p_treated_national_id: input.treatedNationalId?.trim() ? input.treatedNationalId.trim() : null,
    p_scheduled_visit_at: input.scheduledVisitAt ?? null,
  });
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.payment_id || !row.client_secret) {
    throw new Error("Checkout did not start.");
  }
  return {
    paymentId: row.payment_id,
    clientSecret: row.client_secret,
    amountKsh: row.amount_ksh,
    tariffName: row.tariff_name,
  };
}

export async function issueVisitCheckoutCode(patientId: string): Promise<{ code: string; expiresAt: string }> {
  const { data, error } = await supabase.rpc("issue_visit_checkout_code", {
    p_patient_id: patientId,
  });
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.checkout_code || !row.expires_at) throw new Error("Could not issue a visit code.");
  return { code: row.checkout_code, expiresAt: row.expires_at };
}
