import type { NextRequest } from "next/server";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";
import { formatSeconds, maskToDays } from "@/lib/gapeka/interchange";
import { UUID_RE } from "@/lib/geo/stations";

type Stop = { seq: number; arrival_s: number | null; departure_s: number | null; railway_stations: { public_id: string; name: string } | null };

/** GET /api/gapeka/trips/[id] — detail perjalanan + semua pemberhentian (hanya dataset aktif; RLS). */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/gapeka/trips/[id]">) {
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await gapekaClient();
  const { data: t, error } = await supabase.from("gapeka_trips").select("*").eq("id", id).maybeSingle();
  if (error) return gapekaDbError(error);
  if (!t) return Response.json({ error: "Perjalanan tidak ditemukan." }, { status: 404 });
  const { data: stops, error: e2 } = await supabase
    .from("gapeka_trip_stops")
    .select("seq, arrival_s, departure_s, railway_stations(public_id, name)")
    .eq("trip_id", id)
    .order("seq");
  if (e2) return gapekaDbError(e2);
  return Response.json({
    trip: {
      id: t.id,
      trainNumber: t.train_number,
      trainName: t.train_name,
      serviceType: t.service_type,
      category: t.category,
      region: t.region,
      days: maskToDays(t.operating_days),
      validFrom: t.valid_from,
      validUntil: t.valid_until,
    },
    stops: ((stops ?? []) as unknown as Stop[]).map((s) => ({
      seq: s.seq,
      station: s.railway_stations,
      arrive: s.arrival_s == null ? null : formatSeconds(s.arrival_s),
      depart: s.departure_s == null ? null : formatSeconds(s.departure_s),
    })),
    note: "Data jadwal GAPEKA, bukan posisi GPS.",
  });
}
