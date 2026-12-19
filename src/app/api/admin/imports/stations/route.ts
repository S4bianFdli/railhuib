import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import {
  countReasons,
  ImportError,
  MAX_FILE_BYTES,
  parseStationFile,
} from "@/lib/geo/import-stations";
import { UUID_RE } from "@/lib/geo/stations";
import type { Json } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

const CHUNK = 1000; // batas fungsi database import_stations

type DbSummary = {
  counts: Record<string, number>;
  details: { idx: number; status: string; matched: string | null }[];
  inserted: number;
};

/**
 * POST /api/admin/imports/stations (multipart/form-data) — hanya Admin.
 *   file      : .geojson / .json / .csv (maks 4 MB)
 *   mode      : "preview" (default, tidak mengubah data) | "commit"
 *   sourceId  : UUID sumber data (opsional; default OpenStreetMap)
 *
 * Hanya baris berstatus "new" yang disisipkan. Duplikat, konflik kode, dan baris
 * yang sudah ada dilaporkan, tidak pernah ditimpa. Semua stasiun hasil impor
 * berstatus "unverified" dan membawa referensi sumber + id batch.
 */
export async function POST(request: NextRequest) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Permintaan harus multipart/form-data." }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "Field 'file' wajib diisi." }, { status: 400 });
  }
  if (file.size === 0 || file.size > MAX_FILE_BYTES) {
    return Response.json(
      { error: `Ukuran file harus 1 byte sampai ${MAX_FILE_BYTES / 1024 / 1024} MB. Pecah file bila lebih besar.` },
      { status: 413 },
    );
  }
  const mode = form.get("mode") === "commit" ? "commit" : "preview";

  let parsed;
  try {
    parsed = parseStationFile(await file.text(), file.name.slice(0, 200));
  } catch (err) {
    if (err instanceof ImportError) return Response.json({ error: err.message }, { status: 400 });
    return Response.json({ error: "File tidak dapat diproses." }, { status: 400 });
  }

  const supabase = await createClient();

  // Sumber data: wajib tercatat (lisensi/atribusi).
  const sourceParam = form.get("sourceId");
  let sourceQuery = supabase.from("geographic_data_sources").select("id, name");
  if (typeof sourceParam === "string" && sourceParam) {
    if (!UUID_RE.test(sourceParam)) return Response.json({ error: "sourceId tidak valid." }, { status: 400 });
    sourceQuery = sourceQuery.eq("id", sourceParam);
  } else {
    sourceQuery = sourceQuery.eq("name", parsed.format === "trackka" ? "TrackKA Master Stasiun" : "OpenStreetMap");
  }
  const { data: source, error: srcErr } = await sourceQuery.maybeSingle();
  if (srcErr) return Response.json({ error: "Gagal membaca sumber data." }, { status: 500 });
  if (!source) return Response.json({ error: "Sumber data tidak ditemukan." }, { status: 404 });

  const rejectedReport = {
    total: parsed.rejected.length,
    byReason: countReasons(parsed.rejected),
    samples: parsed.rejected.slice(0, 50),
  };
  const base = {
    mode,
    format: parsed.format,
    fileName: file.name,
    source: { id: source.id, name: source.name },
    totalInput: parsed.totalInput,
    valid: parsed.rows.length,
    rejected: rejectedReport,
    warnings: parsed.warnings,
  };

  // Batch hanya dibuat saat commit.
  let batchId: string | null = null;
  if (mode === "commit") {
    const { data: batch, error: batchErr } = await supabase
      .from("geographic_import_batches")
      .insert({ source_id: source.id, status: "processing", file_name: file.name.slice(0, 200) })
      .select("id")
      .single();
    if (batchErr || !batch) return Response.json({ error: "Gagal membuat batch impor." }, { status: 500 });
    batchId = batch.id;
  }

  const total: DbSummary = { counts: {}, details: [], inserted: 0 };
  let failure: string | null = null;

  for (let i = 0; i < parsed.rows.length; i += CHUNK) {
    const chunk = parsed.rows.slice(i, i + CHUNK);
    const { data, error } = await supabase.rpc("import_stations", {
      p_rows: chunk as unknown as Json,
      p_source_id: source.id,
      p_batch_id: batchId ?? undefined,
      p_commit: mode === "commit",
    });
    if (error) {
      failure = error.code === "42501" ? "Akses ditolak." : "Gagal memproses sebagian data.";
      break;
    }
    const s = data as unknown as DbSummary;
    for (const [k, v] of Object.entries(s.counts)) total.counts[k] = (total.counts[k] ?? 0) + v;
    total.inserted += s.inserted;
    if (total.details.length < 200) total.details.push(...s.details.slice(0, 200 - total.details.length));
  }

  if (batchId) {
    await supabase
      .from("geographic_import_batches")
      .update({
        status: failure ? "failed" : "completed",
        error: failure,
        completed_at: new Date().toISOString(),
        stats: {
          totalInput: parsed.totalInput,
          valid: parsed.rows.length,
          rejected: rejectedReport.total,
          counts: total.counts,
          inserted: total.inserted,
        },
      })
      .eq("id", batchId);
  }

  if (failure) {
    return Response.json({ ...base, batchId, db: total, error: failure }, { status: 500 });
  }
  return Response.json({ ...base, batchId, db: total });
}
