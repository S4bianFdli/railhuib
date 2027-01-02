import { dbErrorResponse } from "@/lib/geo/stations";
import { createClient } from "@/lib/supabase/server";

/** GET /api/sightings/summary — publik. Satu penampakan sarana per KA (30 hari terakhir) untuk ikon peta. */
export async function GET(request: Request) {
  const fresh = new URL(request.url).searchParams.has("t");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("train_sighting_summary_v2" as never);
  if (error) return dbErrorResponse(error);
  // KA tanpa sensus tetapi punya aturan admin (mis. Batara Kresna = KRD tetap) memakai foto standar sarana itu
  const rows = (data ?? []) as { train_number: string }[];
  const def = await supabase.rpc("train_default_sarana" as never);
  const have = new Set(rows.map((r) => r.train_number));
  const extra = ((def.data ?? []) as { train_number: string; sarana_kind: string; sarana_class: string; photo_path: string | null; photo_credit: string | null }[])
    .filter((d) => !have.has(d.train_number))
    .map((d) => ({ train_number: d.train_number, sarana_kind: d.sarana_kind, sarana_class: d.sarana_class, unit_number: d.sarana_class, livery_text: null, photo_path: d.photo_path, photo_credit: d.photo_credit, photo_scope: "rule", agree: 0, disagree: 0 }));
  return Response.json({ data: [...rows, ...extra] }, { headers: { "Cache-Control": fresh ? "no-store" : "public, s-maxage=15, stale-while-revalidate=30" } });
}
