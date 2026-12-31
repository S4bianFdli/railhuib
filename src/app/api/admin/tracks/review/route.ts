import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

const listQ = z.object({ west: z.coerce.number().min(-180).max(180), south: z.coerce.number().min(-90).max(90), east: z.coerce.number().min(-180).max(180), north: z.coerce.number().min(-90).max(90) });
const setB = z.object({ ids: z.array(z.uuid()).min(1).max(300), decision: z.enum(["approved", "excluded", "none"]), note: z.string().trim().max(300).optional() });

export async function GET(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const p = listQ.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!p.success) return Response.json({ error: "Parameter west/south/east/north wajib." }, { status: 400 });
  const sb = await gapekaClient();
  const { data, error } = await sb.rpc("admin_track_review_list" as never, { p_west: p.data.west, p_south: p.data.south, p_east: p.data.east, p_north: p.data.north } as never);
  if (error) return gapekaDbError(error);
  return Response.json({ data });
}

export async function POST(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const p = setB.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Body harus {ids, decision, note?}." }, { status: 400 });
  const sb = await gapekaClient();
  const { data, error } = await sb.rpc("admin_track_review_set" as never, { p_ids: p.data.ids, p_decision: p.data.decision, p_note: p.data.note ?? null } as never);
  if (error) return gapekaDbError(error);
  return Response.json({ updated: data });
}
