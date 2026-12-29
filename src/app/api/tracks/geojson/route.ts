import type { NextRequest } from "next/server";
import { dbErrorResponse } from "@/lib/geo/stations";
import { createClient } from "@/lib/supabase/server";

/**
 * GET /api/tracks/geojson?bbox=minLng,minLat,maxLng,maxLat&tolerance=0.0005 — publik.
 * Jalur dalam kotak pandang (maks 5000 fitur, tingkat detail menurut zoom), geometri disederhanakan sesuai toleransi (derajat).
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

  // Tingkat detail menurut zoom: zoom rendah hanya lintas utama/cabang; siding & yard baru muncul saat didekati.
  const zoom = Number(sp.get("zoom"));
  const level = !Number.isFinite(zoom) || sp.get("zoom") === null ? 4 : zoom < 8 ? 1 : zoom < 10 ? 2 : zoom < 12 ? 3 : 4;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("tracks_geojson_v2" as never, {
    p_min_lng: minLng, p_min_lat: minLat, p_max_lng: maxLng, p_max_lat: maxLat, p_tolerance: tolerance, p_level: level,
  } as never);
  if (error) return dbErrorResponse(error);
  return Response.json(data, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } });
}
