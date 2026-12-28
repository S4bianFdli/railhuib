import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

const body = z.object({ source: z.uuid(), step: z.enum(["region", "duplicates", "routing", "routing_a", "routing_b", "routing_c", "gaps"]) });

/** POST: satu langkah analisis (region dipanggil berulang sampai region_remaining = 0). Khusus Admin. */
export async function POST(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const p = body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Body harus {source, step}." }, { status: 400 });
  const sb = await gapekaClient();
  const { data, error } = await sb.rpc("analyze_track_source", { p_source: p.data.source, p_step: p.data.step });
  if (error) return gapekaDbError(error);
  return Response.json(data);
}
