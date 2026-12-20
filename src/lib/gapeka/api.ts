import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

export async function gapekaClient() {
  return (await createClient()) as unknown as SupabaseClient;
}

/** Pesan RAISE EXCEPTION dari fungsi GAPEKA aman ditampilkan (ditulis sendiri, tanpa data sensitif). */
export function gapekaDbError(error: { code?: string; message: string }): Response {
  switch (error.code) {
    case "P0001": return Response.json({ error: error.message }, { status: 409 });
    case "P0002": return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
    case "23505": return Response.json({ error: "Data duplikat." }, { status: 409 });
    case "23503": return Response.json({ error: "Rujukan tidak valid atau masih dipakai." }, { status: 409 });
    case "23514": return Response.json({ error: "Data melanggar aturan validasi." }, { status: 400 });
    case "42501": return Response.json({ error: "Akses ditolak." }, { status: 403 });
    default: return Response.json({ error: "Terjadi kesalahan pada server." }, { status: 500 });
  }
}
