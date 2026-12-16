import { supabase } from "@/integrations/supabase/client";

/** Bearer token for the signed-in portal user. Empty when nobody is signed in. */
export async function sessionAuthorization(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
