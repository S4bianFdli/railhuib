import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

const STATUSES = ["matched", "unmatched", "needs_review"];
const REVIEWS = ["auto", "approved", "rejected"];

/** GET /api/admin/routes/matches?status=&review=&stale=1&limit=&offset= — Admin. Daftar hasil (tanpa geometri; lihat /[id]). */
export async function GET(request: NextRequest) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const sp = request.nextUrl.searchParams;
  const status = sp.get("status"), review = sp.get("review"), stale = sp.get("stale");
  if ((status && !STATUSES.includes(status)) || (review && !REVIEWS.includes(review))) return Response.json({ error: "Filter tidak valid." }, { status: 400 });
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 50) || 50, 1), 200), offset = Math.max(Number(sp.get("offset") ?? 0) || 0, 0);
  const supabase = await gapekaClient();
  let q = supabase
    .from("railway_route_matches")
    .select(
      "id, status, reason, review_status, review_note, stale, stale_reason, length_m, straight_m, detour_ratio, matched_at, algorithm_version, " +
        "from_station:railway_stations!railway_route_matches_from_station_id_fkey(public_id, name, code), " +
        "to_station:railway_stations!railway_route_matches_to_station_id_fkey(public_id, name, code)",
      { count: "exact" },
    )
    .order("matched_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (status) q = q.eq("status", status);
  if (review) q = q.eq("review_status", review);
  if (stale === "1") q = q.eq("stale", true);
  const { data, error, count } = await q;
  if (error) return gapekaDbError(error);
  return Response.json({ data, total: count });
}
