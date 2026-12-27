import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { Database } from "./database.types";

/**
 * Supabase client untuk Server Components, Route Handlers, dan Server Actions.
 * Memakai kunci publishable + cookie sesi pengguna, sehingga semua query tetap
 * tunduk pada RLS. Jangan pernah memakai service-role key di sini.
 */
export async function createClient() {
  // Sesi/token memakai waktu saat ini: paksa render saat request (bukan prerender) sebelum klien auth dibuat.
  await connection();
  const cookieStore = await cookies();

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Dipanggil dari Server Component (cookie read-only).
            // Aman diabaikan: proxy.ts yang menyegarkan sesi.
          }
        },
      },
    },
  );
}
