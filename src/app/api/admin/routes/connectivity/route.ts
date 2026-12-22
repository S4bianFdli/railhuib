import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

const listSchema = z.object({ source: z.uuid(), status: z.enum(["review", "dismissed", "confirmed"]).default("review"), offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(200).default(50) });
const reviewSchema = z.object({ id: z.uuid(), decision: z.enum(["confirm", "dismiss", "reset"]), note: z.string().max(1000).optional() });

/** GET /api/admin/routes/connectivity?source=&status= — daftar kandidat celah (konektivitas meragukan) untuk ditinjau. */
export async function GET(request: NextRequest) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const parsed = listSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return Response.json({ error: "Parameter tidak valid." }, { status: 400 });
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("list_gap_candidates", { p_source: parsed.data.source, p_status: parsed.data.status, p_limit: parsed.data.limit, p_offset: parsed.data.offset });
  if (error) return gapekaDbError(error);
  return Response.json(data);
}

/** POST — keputusan Admin: confirm (jadi tautan graf), dismiss, reset. Alasan wajib (min. 5 karakter) untuk confirm/dismiss. */
export async function POST(request: NextRequest) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const parsed = reviewSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Body harus {id, decision: confirm|dismiss|reset, note?}." }, { status: 400 });
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("review_gap_candidate", { p_id: parsed.data.id, p_decision: parsed.data.decision, p_note: parsed.data.note ?? null });
  if (error) return gapekaDbError(error);
  return Response.json(data);
}
