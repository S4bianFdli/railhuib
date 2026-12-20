import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

/** GET /api/gapeka/active — metadata dataset GAPEKA aktif (publik). Satu sumber untuk web, simulasi, dan bot. */
export async function GET() {
  const supabase = await gapekaClient();
  const { data: ptr, error } = await supabase.from("gapeka_active_dataset").select("version_id, activated_at").maybeSingle();
  if (error) return gapekaDbError(error);
  if (!ptr) return Response.json({ active: null });
  const { data: v, error: e2 } = await supabase
    .from("gapeka_dataset_versions")
    .select("public_id, name, gapeka_label, update_mode, effective_from, effective_until, activated_at")
    .eq("id", ptr.version_id)
    .maybeSingle();
  if (e2) return gapekaDbError(e2);
  const { count } = await supabase.from("gapeka_trips").select("id", { count: "exact", head: true }).eq("version_id", ptr.version_id);
  return Response.json({ active: v ? { ...v, tripCount: count ?? 0 } : null });
}
