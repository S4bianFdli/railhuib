import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";
import { UUID_RE } from "@/lib/geo/stations";

type Ctx = RouteContext<"/api/admin/gapeka/versions/[id]">;
const PUBLIC_RE = /^GPK-\d{4,}$/;

async function resolve(id: string) {
  const col = UUID_RE.test(id) ? "id" : PUBLIC_RE.test(id) ? "public_id" : null;
  if (!col) return { res: Response.json({ error: "ID tidak valid." }, { status: 400 }) };
  const supabase = await gapekaClient();
  const { data, error } = await supabase.from("gapeka_dataset_versions").select("*").eq(col, id).maybeSingle();
  if (error) return { res: gapekaDbError(error) };
  if (!data) return { res: Response.json({ error: "Versi tidak ditemukan." }, { status: 404 }) };
  return { supabase, version: data as { id: string; public_id: string } & Record<string, unknown> };
}

/** GET — detail versi: manifest, jumlah perjalanan, laporan validasi (maks 200). Admin. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  const r = await resolve((await ctx.params).id);
  if (!r.version) return r.res;
  const [manifest, errors, trips] = await Promise.all([
    r.supabase.from("gapeka_coverage_manifest").select("scope_type, scope_value, required").eq("version_id", r.version.id),
    r.supabase.from("gapeka_validation_errors").select("phase, severity, code, message, trip_id").eq("version_id", r.version.id).order("severity").limit(200),
    r.supabase.from("gapeka_trips").select("id", { count: "exact", head: true }).eq("version_id", r.version.id),
  ]);
  if (manifest.error || errors.error || trips.error) return Response.json({ error: "Terjadi kesalahan pada server." }, { status: 500 });
  return Response.json({ version: r.version, coverage: manifest.data, tripCount: trips.count ?? 0, validation: errors.data });
}

/** DELETE — hanya versi draft (dijaga pemicu database). Admin. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  const r = await resolve((await ctx.params).id);
  if (!r.version) return r.res;
  const { error } = await r.supabase.from("gapeka_dataset_versions").delete().eq("id", r.version.id);
  if (error) return gapekaDbError(error);
  return new Response(null, { status: 204 });
}
