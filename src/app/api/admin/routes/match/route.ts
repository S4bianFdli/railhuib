import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";
import { matchPair, pairBBox, type TrackFeature } from "@/lib/routes/match";
import type { LngLat } from "@/lib/sim/route";

const bodySchema = z.object({ version: z.uuid(), limit: z.number().int().min(1).max(25).default(10) });
const TIME_BUDGET_MS = 40_000;

type Pair = {
  a: string; b: string;
  aInfo: { lng: number | null; lat: number | null }; bInfo: { lng: number | null; lat: number | null };
};
type TrackRow = { id: string; source: string | null; geometry: { type: string; coordinates: unknown } };

function toLines(g: TrackRow["geometry"]): LngLat[][] {
  if (g.type === "LineString") return [g.coordinates as LngLat[]];
  if (g.type === "MultiLineString") return g.coordinates as LngLat[][];
  return [];
}

/**
 * POST /api/admin/routes/match — Admin. Body {version, limit}. Memproses sebagian pasangan stasiun berurutan yang belum
 * (atau tidak lagi) punya hasil pencocokan, menyimpan tiap hasil, lalu mengembalikan sisa. Klien memanggil berulang
 * sampai remaining = 0. Aman diulang (idempoten) dan dapat dilanjutkan; kegagalan satu pasangan tidak menghentikan yang lain.
 */
export async function POST(request: NextRequest) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Body harus {version: uuid, limit?: 1..25}." }, { status: 400 });
  const supabase = await gapekaClient();

  const { data: pend, error: pErr } = await supabase.rpc("route_pairs_pending", { p_version: parsed.data.version, p_limit: parsed.data.limit });
  if (pErr) return gapekaDbError(pErr);
  const pairs = (pend as { remaining: number; pairs: Pair[] }).pairs;

  const t0 = Date.now();
  const counts: Record<string, number> = {};
  let processed = 0, failed = 0;
  for (const p of pairs) {
    if (Date.now() - t0 > TIME_BUDGET_MS) break;
    try {
      let features: TrackFeature[] = [], truncated = false;
      if (p.aInfo.lng != null && p.aInfo.lat != null && p.bInfo.lng != null && p.bInfo.lat != null) {
        const [x0, y0, x1, y1] = pairBBox([p.aInfo.lng, p.aInfo.lat], [p.bInfo.lng, p.bInfo.lat]);
        const { data, error } = await supabase.rpc("tracks_in_bbox", { p_min_lng: x0, p_min_lat: y0, p_max_lng: x1, p_max_lat: y1, p_limit: 20000 });
        if (error) throw error;
        const r = data as { truncated: boolean; features: TrackRow[] };
        truncated = r.truncated;
        features = r.features.map((f) => ({ id: f.id, source: f.source, lines: toLines(f.geometry) }));
      }
      const payload = matchPair({ from: p.a, to: p.b, a: p.aInfo, b: p.bInfo, features, truncated });
      const { error } = await supabase.rpc("store_route_match", { p: payload });
      if (error) throw error;
      const k = payload.status === "matched" ? "matched" : `${payload.status}:${payload.reason}`;
      counts[k] = (counts[k] ?? 0) + 1;
      processed++;
    } catch {
      failed++;
    }
  }
  return Response.json({ processed, failed, remaining: Math.max(0, (pend as { remaining: number }).remaining - processed), counts });
}
