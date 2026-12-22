import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient } from "@/lib/gapeka/api";

const body = z.object({ source: z.uuid(), batch: z.uuid(), chunk: z.number().int().min(0).max(100000), features: z.array(z.unknown()).max(500) });

/** POST: satu potongan (≤500 fitur) ke staging. Idempoten; satu transaksi; kegagalan dicatat per potongan. Khusus Admin. */
export async function POST(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const p = body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Body harus {source, batch, chunk, features[≤500]}." }, { status: 400 });
  const sb = await gapekaClient();
  const { data, error } = await sb.rpc("stage_track_chunk", { p_source: p.data.source, p_batch: p.data.batch, p_chunk: p.data.chunk, p_features: p.data.features });
  if (error) {
    await sb.rpc("record_track_chunk_failure", { p_batch: p.data.batch, p_chunk: p.data.chunk, p_error: error.message });
    return Response.json({ error: "Potongan gagal diproses.", chunk: p.data.chunk }, { status: 422 });
  }
  return Response.json(data);
}
