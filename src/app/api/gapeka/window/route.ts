import type { NextRequest } from "next/server";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

/**
 * GET /api/gapeka/window?s=<detik 0..86399>&d=<hari 0..6, 0=Senin>&ahead=<detik, ≤21600>&back=<detik, ≤3600> — publik.
 * Perjalanan dataset GAPEKA AKTIF yang berjalan pada jendela waktu [sekarang-back, sekarang+ahead] (WIB), termasuk
 * perjalanan lintas tengah malam. Format v2 + `b` (basis hari layanan, detik) dan `r` (wilayah) per perjalanan.
 * Jadwal, bukan GPS; posisi dihitung klien (Schedule-Based Simulation).
 */
const int = (v: string | null, def: number) => (v === null ? def : Number(v));
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const s = Number(sp.get("s")), d = Number(sp.get("d"));
  const ahead = int(sp.get("ahead"), 0), back = int(sp.get("back"), 0);
  if (![s, d, ahead, back].every(Number.isInteger) || s < 0 || s > 86399 || d < 0 || d > 6 || ahead < 0 || back < 0) {
    return Response.json({ error: "Parameter s (0..86399), d (0..6), ahead/back (bilangan bulat ≥ 0) tidak valid." }, { status: 400 });
  }
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("gapeka_trips_window", {
    p_now_s: s, p_dow: d, p_ahead_s: Math.min(ahead, 21600), p_back_s: Math.min(back, 3600),
  });
  if (error) return gapekaDbError(error);
  return Response.json(
    { ...(data as object), note: "Jadwal GAPEKA; posisi pada peta dihitung (Schedule-Based Simulation), bukan GPS." },
    { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } },
  );
}
