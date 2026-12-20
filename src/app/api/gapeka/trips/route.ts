import type { NextRequest } from "next/server";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";
import { formatSeconds, maskToDays } from "@/lib/gapeka/interchange";

type Stop = { trip_id: string; seq: number; arrival_s: number | null; departure_s: number | null; railway_stations: { public_id: string; name: string } | null };

/**
 * GET /api/gapeka/trips?q=&station=STA-0001&limit=&offset= — perjalanan pada dataset aktif saja (publik).
 * Ini JADWAL, bukan posisi GPS.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 30) || 30, 1), 100);
  const offset = Math.max(Number(sp.get("offset") ?? 0) || 0, 0);
  const q = (sp.get("q") ?? "").trim().replace(/[%,()*\\]/g, "").slice(0, 60);
  const station = sp.get("station");
  if (station && !/^STA-\d{4,}$/.test(station)) return Response.json({ error: "Parameter station tidak valid." }, { status: 400 });

  const supabase = await gapekaClient();
  const { data: ptr, error: pErr } = await supabase.from("gapeka_active_dataset").select("version_id").maybeSingle();
  if (pErr) return gapekaDbError(pErr);
  if (!ptr) return Response.json({ active: null, data: [], total: 0 });

  let tripIds: string[] | null = null;
  if (station) {
    const { data: st, error } = await supabase.from("railway_stations").select("id").eq("public_id", station).maybeSingle();
    if (error) return gapekaDbError(error);
    if (!st) return Response.json({ data: [], total: 0 });
    const { data: ts, error: e2 } = await supabase
      .from("gapeka_trip_stops")
      .select("trip_id, gapeka_trips!inner(version_id)")
      .eq("station_id", st.id)
      .eq("gapeka_trips.version_id", ptr.version_id)
      .limit(2000);
    if (e2) return gapekaDbError(e2);
    tripIds = [...new Set((ts ?? []).map((r: { trip_id: string }) => r.trip_id))];
    if (!tripIds.length) return Response.json({ data: [], total: 0 });
  }

  let query = supabase
    .from("gapeka_trips")
    .select("id, train_number, train_name, service_type, category, region, operating_days", { count: "exact" })
    .eq("version_id", ptr.version_id)
    .order("train_number")
    .range(offset, offset + limit - 1);
  if (q) query = query.or(`train_number.ilike.%${q}%,train_name.ilike.%${q}%`);
  if (tripIds) query = query.in("id", tripIds);
  const { data: trips, count, error } = await query;
  if (error) return gapekaDbError(error);

  const ids = (trips ?? []).map((t: { id: string }) => t.id);
  const ends = new Map<string, { first?: Stop; last?: Stop }>();
  if (ids.length) {
    const { data: stops, error: sErr } = await supabase
      .from("gapeka_trip_stops")
      .select("trip_id, seq, arrival_s, departure_s, railway_stations(public_id, name)")
      .in("trip_id", ids)
      .order("seq")
      .limit(20000);
    if (sErr) return gapekaDbError(sErr);
    for (const s of (stops ?? []) as unknown as Stop[]) {
      const e = ends.get(s.trip_id) ?? {};
      if (!e.first) e.first = s;
      e.last = s;
      ends.set(s.trip_id, e);
    }
  }

  const data = (trips ?? []).map((t: Record<string, unknown> & { id: string; operating_days: number }) => {
    const e = ends.get(t.id);
    const fmt = (v: number | null | undefined) => (v == null ? null : formatSeconds(v));
    return {
      id: t.id,
      trainNumber: t.train_number,
      trainName: t.train_name,
      serviceType: t.service_type,
      category: t.category,
      region: t.region,
      days: maskToDays(t.operating_days),
      origin: e?.first ? { station: e.first.railway_stations, departs: fmt(e.first.departure_s ?? e.first.arrival_s) } : null,
      destination: e?.last ? { station: e.last.railway_stations, arrives: fmt(e.last.arrival_s ?? e.last.departure_s) } : null,
    };
  });
  return Response.json({ data, total: count ?? 0, note: "Data jadwal GAPEKA, bukan posisi GPS." });
}
