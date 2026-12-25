import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Klien service_role: HANYA untuk pekerja latar di server. Kunci dari env server; tidak pernah ke browser. */
export function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
