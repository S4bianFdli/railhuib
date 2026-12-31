import type { NextRequest } from "next/server";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

/**
 * GET /api/klb/window?date=YYYY-MM-DD&s=<detik 0..86399>&ahead=&back= — publik.
 * KLB komunitas yang sudah TERBIT pada jendela waktu simulasi (format v2 sama dengan /api/gapeka/window).
 * Info komunitas, bukan pengumuman resmi; posisi dihitung dari jadwal, bukan GPS.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const date = sp.get("date") ?? "", s = Number(sp.get("s")), ahead = Number(sp.get("ahead") ?? 0), back = Number(sp.get("back") ?? 0);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || ![s, ahead, back].every(Number.isInteger) || s < 0 || s > 86399 || ahead < 0 || back < 0) {
    return Response.json({ error: "Parameter date, s, ahead, back tidak valid." }, { status: 400 });
  }
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("klb_trips_window", { p_now_s: s, p_date: date, p_ahead_s: Math.min(ahead, 21600), p_back_s: Math.min(back, 3600) });
  if (error) return gapekaDbError(error);
  return Response.json(data, { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } });
}
