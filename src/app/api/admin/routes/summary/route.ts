import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

/** GET /api/admin/routes/summary?version=<uuid> — Admin. Ringkasan status rute per perjalanan/pasangan + stasiun bermasalah. */
export async function GET(request: NextRequest) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const v = z.uuid().safeParse(request.nextUrl.searchParams.get("version"));
  if (!v.success) return Response.json({ error: "Parameter version (uuid) wajib." }, { status: 400 });
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("route_mapping_summary", { p_version: v.data });
  if (error) return gapekaDbError(error);
  return Response.json({ data });
}
