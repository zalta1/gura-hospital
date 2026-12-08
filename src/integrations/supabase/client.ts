import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";

function resolveSupabaseUrl(): string {
  const envUrl = import.meta.env["VITE_SUPABASE_URL"] ?? "";
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host !== "localhost" && host !== "127.0.0.1") {
      return `${window.location.origin}/supabase`;
    }
  }
  return envUrl;
}

const supabaseUrl = resolveSupabaseUrl();
const supabaseKey =
  import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ??
  import.meta.env["VITE_SUPABASE_ANON_KEY"] ??
  "";

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function createSupabaseFetch(key: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, header) => headers.set(header, value));
    }
    if (isNewSupabaseApiKey(key) && headers.get("Authorization") === `Bearer ${key}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", key);
    return fetch(input, { ...init, headers });
  };
}

const isBrowser = typeof window !== "undefined";

export const supabase = createClient<Database>(
  supabaseUrl || "http://127.0.0.1:54321",
  supabaseKey || "public-anon-key",
  {
    ...(supabaseKey ? { global: { fetch: createSupabaseFetch(supabaseKey) } } : {}),
    auth: isBrowser
      ? {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storage: window.localStorage,
        }
      : {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
  },
);
