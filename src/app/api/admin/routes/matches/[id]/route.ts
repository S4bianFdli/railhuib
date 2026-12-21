import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

/** GET /api/admin/routes/matches/[id] — Admin. Detail: geometri kandidat, stasiun, metrik, riwayat. */
export async function GET(_req: Request, ctx: RouteContext<"/api/admin/routes/matches/[id]">) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const id = z.uuid().safeParse((await ctx.params).id);
  if (!id.success) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("route_match_detail", { p_id: id.data });
  if (error) return gapekaDbError(error);
  return Response.json({ data });
}
