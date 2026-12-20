import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";
import { UUID_RE } from "@/lib/geo/stations";

/** POST /api/admin/gapeka/versions/[id]/validate — Admin. Menghitung ulang laporan validasi. */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/admin/gapeka/versions/[id]/validate">) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return Response.json({ error: "ID versi harus berupa UUID." }, { status: 400 });
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("validate_gapeka_version", { p_version: id });
  if (error) return gapekaDbError(error);
  return Response.json(data);
}
