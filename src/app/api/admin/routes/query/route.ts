import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";
import { loadRouteGraph } from "@/lib/routes/graph-loader";

const bodySchema = z.object({ from: z.string().min(1).max(40), to: z.string().min(1).max(40), network: z.string().max(40).optional() });

/** POST /api/admin/routes/query — Admin. Uji rute antar dua stasiun memakai ID stabil master (public_id). Tidak menyimpan apa pun. */
export async function POST(request: NextRequest) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Body harus {from, to, network?} (public_id stasiun)." }, { status: 400 });
  const supabase = await gapekaClient();
  const { data, error } = await supabase.from("railway_stations").select("id, public_id, name, geom").in("public_id", [parsed.data.from, parsed.data.to]);
  if (error) return gapekaDbError(error);
  const pt = (g: unknown): [number | null, number | null] => {
    const x = g as { coordinates?: [number, number] } | null; return x?.coordinates ? [x.coordinates[0], x.coordinates[1]] : [null, null];
  };
  const byPid = new Map((data ?? []).map((s) => [s.public_id as string, s]));
  const a = byPid.get(parsed.data.from), b = byPid.get(parsed.data.to);
  if (!a || !b) return Response.json({ error: "Stasiun tidak ditemukan (periksa public_id)." }, { status: 404 });
  let graph;
  try { graph = await loadRouteGraph((fn, args) => supabase.rpc(fn, args) as never); }
  catch (e) { return Response.json({ error: `Graf rute gagal dimuat: ${(e as Error).message}` }, { status: 502 }); }
  const [alng, alat] = pt(a.geom), [blng, blat] = pt(b.geom);
  const res = graph.route({ id: a.id, publicId: a.public_id, lng: alng, lat: alat }, { id: b.id, publicId: b.public_id, lng: blng, lat: blat }, { network: parsed.data.network, cache: false });
  return Response.json({ result: res, from: a.name, to: b.name });
}
