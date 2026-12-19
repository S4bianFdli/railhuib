import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "./database.types";

/** Supabase client untuk Client Components. Hanya memakai kunci publishable. */
export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}
