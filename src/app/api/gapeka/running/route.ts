import type { NextRequest } from "next/server";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

/**
 * GET /api/gapeka/running?s=<detik 0..86399>&d=<hari 0..6, 0=Senin> — publik.
 * Perjalanan pada dataset GAPEKA AKTIF yang berjalan menurut JADWAL pada waktu setempat (WIB) tersebut, lengkap dengan
 * perhentian, koordinat stasiun (bila ada) dan waktu, dalam format ringkas v2 (lihat decodeRunning di src/lib/sim/legs.ts):
 * {v, total, truncated, st, legs, trips}. `truncated` = true bila KA yang berjalan melebihi 3000 (tidak lagi diam-diam). Bukan posisi GPS; posisi dihitung klien (Schedule-Based Simulation).
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const s = Number(sp.get("s")), d = Number(sp.get("d"));
  if (!Number.isInteger(s) || s < 0 || s > 86399 || !Number.isInteger(d) || d < 0 || d > 6) {
    return Response.json({ error: "Parameter s (0..86399) dan d (0..6) wajib bilangan bulat." }, { status: 400 });
  }
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("gapeka_running_trips", { p_now_s: s, p_dow: d });
  if (error) return gapekaDbError(error);
  return Response.json(
    { ...(data as object), note: "Jadwal GAPEKA; posisi pada peta dihitung (Schedule-Based Simulation), bukan GPS." },
    { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } },
  );
}
