import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { dbErrorResponse, UUID_RE } from "@/lib/geo/stations";
import { createClient } from "@/lib/supabase/server";

/** DELETE /api/connections/[id] — hanya Admin. Penghapusan tercatat di riwayat (trigger database). */
export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/connections/[id]">) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await createClient();
  const { data, error } = await supabase.from("railway_network_connections").delete().eq("id", id).select("id").maybeSingle();
  if (error) return dbErrorResponse(error);
  if (!data) return Response.json({ error: "Hubungan tidak ditemukan." }, { status: 404 });
  return new Response(null, { status: 204 });
}
