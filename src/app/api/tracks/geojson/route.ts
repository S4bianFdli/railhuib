import type { NextRequest } from "next/server";
import { dbErrorResponse } from "@/lib/geo/stations";
import { createClient } from "@/lib/supabase/server";

/**
 * GET /api/tracks/geojson?bbox=minLng,minLat,maxLng,maxLat&tolerance=0.0005 — publik.
 * Jalur dalam kotak pandang (maks 3000 fitur), geometri disederhanakan sesuai toleransi (derajat).
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parts = (sp.get("bbox") ?? "").split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return Response.json({ error: "Parameter bbox wajib: minLng,minLat,maxLng,maxLat." }, { status: 400 });
  }
  const [minLng, minLat, maxLng, maxLat] = parts;
  if (minLng >= maxLng || minLat >= maxLat) return Response.json({ error: "bbox tidak valid." }, { status: 400 });
  const tol = Number(sp.get("tolerance") ?? 0.0005);
  const tolerance = Number.isFinite(tol) ? Math.min(Math.max(tol, 0), 0.05) : 0.0005;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("tracks_geojson", {
    p_min_lng: minLng, p_min_lat: minLat, p_max_lng: maxLng, p_max_lat: maxLat, p_tolerance: tolerance,
  });
  if (error) return dbErrorResponse(error);
  return Response.json(data, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } });
}
