import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

export async function gapekaClient() {
  return (await createClient()) as unknown as SupabaseClient;
}

export { gapekaDbError } from "./db-error";
