import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";
import { loadRouteGraph } from "@/lib/routes/graph-loader";

const bodySchema = z.object({ version: z.uuid(), limit: z.number().int().min(1).max(200).default(50) });
const TIME_BUDGET_MS = 40_000;

type Pair = {
  a: string; b: string;
  aInfo: { publicId: string | null; lng: number | null; lat: number | null }; bInfo: { publicId: string | null; lng: number | null; lat: number | null };
};

/**
 * POST /api/admin/routes/match — Admin. Body {version, limit}. Memproses sebagian pasangan stasiun berurutan yang belum
 * (atau tidak lagi) punya hasil, memakai Route Engine v2 pada graf tervalidasi (is_routable) yang dimuat sekali per versi dataset.
 * Idempoten & dapat dilanjutkan; kegagalan satu pasangan tidak menghentikan yang lain. Tidak pernah menghasilkan garis lurus.
 */
export async function POST(request: NextRequest) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Body harus {version: uuid, limit?: 1..200}." }, { status: 400 });
  const supabase = await gapekaClient();

  const { data: pend, error: pErr } = await supabase.rpc("route_pairs_pending", { p_version: parsed.data.version, p_limit: parsed.data.limit });
  if (pErr) return gapekaDbError(pErr);
  const pairs = (pend as { remaining: number; pairs: Pair[] }).pairs;

  let graph;
  try { graph = await loadRouteGraph((fn, args) => supabase.rpc(fn, args) as never); }
  catch (e) { return Response.json({ error: `Graf rute gagal dimuat: ${(e as Error).message}` }, { status: 502 }); }

  const t0 = Date.now();
  const counts: Record<string, number> = {};
  let processed = 0, failed = 0;
  for (const p of pairs) {
    if (Date.now() - t0 > TIME_BUDGET_MS) break;
    try {
      const res = graph.route({ id: p.a, publicId: p.aInfo.publicId, lng: p.aInfo.lng, lat: p.aInfo.lat }, { id: p.b, publicId: p.bInfo.publicId, lng: p.bInfo.lng, lat: p.bInfo.lat }, { cache: false });
      const { error } = await supabase.rpc("store_route_match", { p: res });
      if (error) throw error;
      const k = res.status === "matched" ? "matched" : `${res.status}:${res.reason}`;
      counts[k] = (counts[k] ?? 0) + 1;
      processed++;
    } catch { failed++; }
  }
  return Response.json({
    processed, failed, remaining: Math.max(0, (pend as { remaining: number }).remaining - processed), counts,
    network: { version: graph.datasetVersion, ...graph.stats },
  });
}
