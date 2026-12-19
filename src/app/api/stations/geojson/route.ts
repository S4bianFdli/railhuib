import { dbErrorResponse } from "@/lib/geo/stations";
import { createClient } from "@/lib/supabase/server";

const PAGE = 1000; // batas baris default PostgREST
const MAX_PAGES = 20;

/**
 * GET /api/stations/geojson — publik.
 * FeatureCollection titik stasiun yang koordinatnya diketahui. Stasiun tanpa koordinat
 * tidak disertakan (tidak ada titik tebakan). Status verifikasi ikut dikirim agar UI jujur.
 */
export async function GET() {
  const supabase = await createClient();
  const features: unknown[] = [];

  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await supabase
      .from("railway_stations_public")
      .select("public_id,name,code,province,daop_divre,status,verification_status,latitude,longitude")
      .not("latitude", "is", null)
      .not("longitude", "is", null)
      .order("public_id", { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) return dbErrorResponse(error);
    for (const r of data) {
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [r.longitude, r.latitude] },
        properties: {
          id: r.public_id,
          name: r.name,
          code: r.code,
          province: r.province,
          daop: r.daop_divre,
          status: r.status,
          verification: r.verification_status,
        },
      });
    }
    if (data.length < PAGE) break;
  }

  return Response.json(
    { type: "FeatureCollection", features },
    { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } },
  );
}
