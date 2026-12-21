import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

const body = z.object({ decision: z.enum(["approve", "reject", "reset"]), note: z.string().trim().max(1000).optional() });

/** POST /api/admin/routes/matches/[id]/review — Admin. Setujui/tolak/reset; aturan alasan wajib ditegakkan di database. */
export async function POST(req: Request, ctx: RouteContext<"/api/admin/routes/matches/[id]/review">) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const id = z.uuid().safeParse((await ctx.params).id);
  const b = body.safeParse(await req.json().catch(() => null));
  if (!id.success || !b.success) return Response.json({ error: "Permintaan tidak valid." }, { status: 400 });
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("review_route_match", { p_id: id.data, p_decision: b.data.decision, p_note: b.data.note ?? null });
  if (error) return gapekaDbError(error);
  return Response.json({ data });
}
