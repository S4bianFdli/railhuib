import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { dbErrorResponse, PUBLIC_ID_RE, UUID_RE } from "@/lib/geo/stations";
import { createClient } from "@/lib/supabase/server";

/** GET /api/connections?station=STA-0001&limit= — publik. Daftar hubungan antarstasiun (graf), bukan jadwal. */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const station = sp.get("station");
  if (station && !PUBLIC_ID_RE.test(station)) {
    return Response.json({ error: "Parameter station harus berupa ID publik (STA-0001)." }, { status: 400 });
  }
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 200) || 200, 1), 500);
  const supabase = await createClient();
  let q = supabase.from("railway_connections_public").select("*").order("created_at", { ascending: true }).limit(limit);
  if (station) q = q.or(`from_station.eq.${station},to_station.eq.${station}`);
  const { data, error } = await q;
  if (error) return dbErrorResponse(error);
  return Response.json({ data });
}

const createSchema = z
  .object({
    from: z.string().regex(PUBLIC_ID_RE),
    to: z.string().regex(PUBLIC_ID_RE),
    lineType: z.enum(["single", "double", "multiple", "unknown"]).default("unknown"),
    trackId: z.string().regex(UUID_RE).optional(),
    sourceReference: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((v) => v.from !== v.to, { message: "Stasiun asal dan tujuan harus berbeda." });

/**
 * POST /api/connections — hanya Admin. Hubungan bersifat tak berarah: pasangan disimpan dengan urutan UUID
 * yang konsisten sehingga A–B dan B–A tidak dobel. Tanpa trackId, geometri berstatus "unresolved".
 */
export async function POST(request: NextRequest) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "Body harus berupa JSON." }, { status: 400 });
  }
  const parsed = createSchema.safeParse(json);
  if (!parsed.success) {
    return Response.json(
      { error: "Input tidak valid.", issues: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })) },
      { status: 400 },
    );
  }
  const b = parsed.data;
  const supabase = await createClient();

  const { data: stations, error: sErr } = await supabase
    .from("railway_stations")
    .select("id, public_id")
    .in("public_id", [b.from, b.to]);
  if (sErr) return dbErrorResponse(sErr);
  const a = stations?.find((s) => s.public_id === b.from);
  const z = stations?.find((s) => s.public_id === b.to);
  if (!a || !z) return Response.json({ error: "Stasiun tidak ditemukan." }, { status: 404 });

  if (b.trackId) {
    const { data: track, error: tErr } = await supabase.from("railway_tracks").select("id").eq("id", b.trackId).maybeSingle();
    if (tErr) return dbErrorResponse(tErr);
    if (!track) return Response.json({ error: "Jalur tidak ditemukan." }, { status: 404 });
  }

  const [fromId, toId] = a.id < z.id ? [a.id, z.id] : [z.id, a.id];
  const { data, error } = await supabase
    .from("railway_network_connections")
    .insert({
      from_station_id: fromId,
      to_station_id: toId,
      track_id: b.trackId ?? null,
      line_type: b.lineType,
      geometry_status: b.trackId ? "incomplete" : "unresolved",
      source_reference: b.sourceReference ?? null,
    })
    .select("id")
    .single();
  if (error) {
    // Pasangan terbalik (B–A) sudah ada? Unique index hanya menjaga arah yang sama, jadi urutan dinormalkan di atas.
    return dbErrorResponse(error);
  }
  return Response.json({ id: data.id }, { status: 201 });
}
