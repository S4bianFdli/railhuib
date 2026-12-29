import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";
import { interchangeSchema } from "@/lib/gapeka/interchange";
import { importTripsInto } from "@/lib/gapeka/import-trips";

const MAX_BODY = 4 * 1024 * 1024; // batas body fungsi Vercel ~4,5 MB

/** GET /api/admin/gapeka/versions — daftar semua versi dataset (Admin). */
export async function GET() {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  const supabase = await gapekaClient();
  const { data, error } = await supabase
    .from("gapeka_dataset_versions")
    .select("id, public_id, name, gapeka_label, update_mode, effective_from, effective_until, status, created_at, validated_at, activated_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return gapekaDbError(error);
  return Response.json({ data });
}

/**
 * POST /api/admin/gapeka/versions — Admin. Body: dokumen "railhub-gapeka/1" (JSON).
 * Membuat versi DRAFT + manifest cakupan, mengimpor perjalanan, lalu memvalidasi. Tidak mengaktifkan apa pun.
 * Perjalanan dengan stasiun yang tidak dikenal TIDAK diimpor dan dicatat sebagai kesalahan impor
 * (versi tidak dapat divalidasi/aktif sampai diimpor ulang dengan data yang benar).
 */
export async function POST(request: NextRequest) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) return Response.json({ error: "Body per permintaan maksimal 4 MB (unggah besar dipecah otomatis oleh halaman admin)." }, { status: 413 });

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "Body harus berupa JSON." }, { status: 400 });
  }
  const parsed = interchangeSchema.safeParse(json);
  if (!parsed.success) {
    return Response.json(
      { error: "Dokumen tidak valid.", issues: parsed.error.issues.slice(0, 50).map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const doc = parsed.data;
  const supabase = await gapekaClient();

  const { data: created, error: cErr } = await supabase.rpc("create_gapeka_version", {
    p_meta: {
      name: doc.version.name,
      gapeka_label: doc.version.gapekaLabel ?? null,
      update_mode: doc.version.mode,
      effective_from: doc.version.effectiveFrom,
      effective_until: doc.version.effectiveUntil ?? null,
      notes: doc.version.notes ?? null,
    },
    p_coverage: doc.coverage,
  });
  if (cErr) return gapekaDbError(cErr);
  const version = created as { id: string; public_id: string; copied_trips: number };

  const out = await importTripsInto(supabase, version.id, doc.trips, doc.stationNames);
  if (out.error) {
    return Response.json(
      { error: "Gagal mengimpor sebagian perjalanan; versi draft tetap ada dan dapat dihapus.", versionId: version.public_id, imported: out.imported },
      { status: 500 },
    );
  }
  const { imported, rejected, nameMismatch } = out;

  // Mode bertahap: klien mengirim perjalanan per potongan ke /versions/[id]/trips lalu memvalidasi sendiri.
  if (request.nextUrl.searchParams.get("chunked") === "1") {
    return Response.json(
      { version: { id: version.id, publicId: version.public_id }, copiedFromActive: version.copied_trips, imported, rejected: { total: rejected.length, unresolvedStations: [...new Set(rejected.flatMap((r) => r.missingStations))].sort(), nameMismatch } },
      { status: 201 },
    );
  }

  const { data: validation, error: vErr } = await supabase.rpc("validate_gapeka_version", { p_version: version.id });
  if (vErr) return gapekaDbError(vErr);

  return Response.json(
    {
      version: { id: version.id, publicId: version.public_id },
      copiedFromActive: version.copied_trips,
      imported,
      rejected: {
        total: rejected.length,
        unresolvedStations: [...new Set(rejected.flatMap((r) => r.missingStations))].sort(),
        nameMismatch: [...nameMismatch].sort(),
        samples: rejected.slice(0, 50),
      },
      validation,
    },
    { status: 201 },
  );
}
