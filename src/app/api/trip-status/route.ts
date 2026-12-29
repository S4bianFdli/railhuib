import { dbErrorResponse } from "@/lib/geo/stations";
import { createClient } from "@/lib/supabase/server";

/** GET /api/trip-status — publik. Status harian KA (terlambat/lebih awal/batal) untuk kemarin & hari ini (WIB). */
export async function GET() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("trip_status_today" as never);
  if (error) return dbErrorResponse(error);
  return Response.json({ data }, { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } });
}
