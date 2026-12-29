import { dbErrorResponse } from "@/lib/geo/stations";
import { createClient } from "@/lib/supabase/server";

/** GET /api/sightings/summary — publik. Satu penampakan sarana per KA (30 hari terakhir) untuk ikon peta. */
export async function GET(request: Request) {
  const fresh = new URL(request.url).searchParams.has("t");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("train_sighting_summary_v2" as never);
  if (error) return dbErrorResponse(error);
  return Response.json({ data }, { headers: { "Cache-Control": fresh ? "no-store" : "public, s-maxage=15, stale-while-revalidate=30" } });
}
