import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient } from "@/lib/gapeka/api";
import { importTripsInto } from "@/lib/gapeka/import-trips";
import { tripChunkSchema } from "@/lib/gapeka/interchange";
import { UUID_RE } from "@/lib/geo/stations";

const MAX_BODY = 4 * 1024 * 1024;

/** POST /api/admin/gapeka/versions/[id]/trips — Admin. Menambah satu potongan perjalanan ke versi DRAFT (unggah bertahap). */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/admin/gapeka/versions/[id]/trips">) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return Response.json({ error: "ID versi harus berupa UUID." }, { status: 400 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return Response.json({ error: "Potongan maksimal 4 MB." }, { status: 413 });
  let json: unknown;
  try { json = await request.json(); } catch { return Response.json({ error: "Body harus berupa JSON." }, { status: 400 }); }
  const parsed = tripChunkSchema.safeParse(json);
  if (!parsed.success) {
    return Response.json({ error: "Potongan tidak valid.", issues: parsed.error.issues.slice(0, 30).map((i) => ({ path: i.path.join("."), message: i.message })) }, { status: 400 });
  }
  const supabase = await gapekaClient();
  const { data: v } = await supabase.from("gapeka_dataset_versions").select("status").eq("id", id).maybeSingle();
  if (!v) return Response.json({ error: "Versi tidak ditemukan." }, { status: 404 });
  if ((v as { status: string }).status !== "draft") return Response.json({ error: "Hanya versi draft yang dapat ditambah perjalanan." }, { status: 409 });
  const out = await importTripsInto(supabase, id, parsed.data.trips, parsed.data.stationNames);
  if (out.error) return Response.json({ error: "Gagal mengimpor potongan.", imported: out.imported }, { status: 500 });
  return Response.json({
    imported: out.imported,
    rejected: { total: out.rejected.length, unresolvedStations: [...new Set(out.rejected.flatMap((r) => r.missingStations))].sort(), nameMismatch: out.nameMismatch },
  });
}
