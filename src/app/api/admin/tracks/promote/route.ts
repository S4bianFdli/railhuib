import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

const body = z.object({ source: z.uuid(), dryRun: z.boolean().default(true), limit: z.number().int().min(1).max(2000).default(1000) });

/** POST: promosi bertahap ke railway_tracks (dry-run default). Hanya operating tervalidasi; is_routable hanya untuk `validated`. Khusus Admin. */
export async function POST(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const p = body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Body harus {source, dryRun?, limit?}." }, { status: 400 });
  const sb = await gapekaClient();
  const { data, error } = await sb.rpc("promote_track_source", { p_source: p.data.source, p_dry_run: p.data.dryRun, p_limit: p.data.limit });
  if (error) return gapekaDbError(error);
  return Response.json(data);
}
