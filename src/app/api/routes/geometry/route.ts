import type { NextRequest } from "next/server";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/routes/geometry?ids=a,b,c (maks 100) — publik. Geometri HANYA untuk hasil yang usable
 * (matched & tidak ditolak & tidak usang, atau needs_review yang disetujui admin). ID lain tidak muncul.
 */
export async function GET(request: NextRequest) {
  const ids = (request.nextUrl.searchParams.get("ids") ?? "").split(",").filter(Boolean);
  if (!ids.length || ids.length > 100 || !ids.every((i) => UUID.test(i))) return Response.json({ error: "ids: 1..100 uuid dipisah koma." }, { status: 400 });
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("route_match_geometries", { p_ids: ids });
  if (error) return gapekaDbError(error);
  return Response.json({ routes: data }, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } });
}
