import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";
import { interchangeSchema, tripToRpc } from "@/lib/gapeka/interchange";
import { namesCompatible } from "@/lib/gapeka/station-match";

const MAX_BODY = 4 * 1024 * 1024; // batas body fungsi Vercel ~4,5 MB
const TRIP_CHUNK = 100;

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
  if (len > MAX_BODY) return Response.json({ error: "Body maksimal 4 MB; pecah dokumen per wilayah." }, { status: 413 });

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

  // Resolusi rujukan stasiun -> uuid. "STA-xxxx" lewat ID publik; "code:XXX" lewat kode (harus unik) + pemeriksaan nama.
  const refs = [...new Set(doc.trips.flatMap((t) => t.stops.map((s) => s.station)))];
  const stationIds = new Map<string, string>();
  const nameMismatch = new Set<string>();
  const byPublic = refs.filter((r) => r.startsWith("STA-"));
  const byCode = refs.filter((r) => r.startsWith("code:")).map((r) => r.slice(5));
  for (let i = 0; i < byPublic.length; i += 500) {
    const { data, error } = await supabase.from("railway_stations").select("id, public_id").in("public_id", byPublic.slice(i, i + 500));
    if (error) return gapekaDbError(error);
    for (const s of (data ?? []) as { id: string; public_id: string }[]) stationIds.set(s.public_id, s.id);
  }
  for (let i = 0; i < byCode.length; i += 500) {
    const { data, error } = await supabase.from("railway_stations").select("id, code, name, alt_names").in("code", byCode.slice(i, i + 500));
    if (error) return gapekaDbError(error);
    for (const s of (data ?? []) as { id: string; code: string; name: string; alt_names: string[] | null }[]) {
      const ref = `code:${s.code}`;
      const srcName = doc.stationNames?.[ref];
      if (srcName && !namesCompatible(srcName, [s.name, ...(s.alt_names ?? [])])) { nameMismatch.add(ref); continue; }
      stationIds.set(ref, s.id);
    }
  }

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

  const rows: unknown[] = [];
  const rejected: { trainNumber: string; missingStations: string[] }[] = [];
  for (const t of doc.trips) {
    const r = tripToRpc(t, stationIds);
    if (r.missing) rejected.push({ trainNumber: t.trainNumber, missingStations: r.missing });
    else rows.push(r.row);
  }

  let imported = 0;
  for (let i = 0; i < rows.length; i += TRIP_CHUNK) {
    const { data, error } = await supabase.rpc("import_gapeka_trips", { p_version: version.id, p_trips: rows.slice(i, i + TRIP_CHUNK) });
    if (error) {
      return Response.json(
        { error: "Gagal mengimpor sebagian perjalanan; versi draft tetap ada dan dapat dihapus.", versionId: version.public_id, imported },
        { status: 500 },
      );
    }
    imported += Number(data);
  }

  if (rejected.length) {
    await supabase.from("gapeka_validation_errors").insert(
      rejected.slice(0, 500).map((r) => ({
        version_id: version.id,
        phase: "import",
        severity: "error",
        code: "UNRESOLVED_STATION",
        message: `KA ${r.trainNumber}: stasiun tidak dikenal/ambigu: ${r.missingStations.filter((x) => !nameMismatch.has(x)).slice(0, 10).join(", ")}${r.missingStations.some((x) => nameMismatch.has(x)) ? " | nama tidak cocok dengan database: " + r.missingStations.filter((x) => nameMismatch.has(x)).slice(0, 10).join(", ") : ""}`,
      })),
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
