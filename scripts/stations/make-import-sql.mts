// Membuat SQL import master stasiun (bertahap, idempoten) dari berkas TrackKA/RailHub master. TIDAK menyentuh database.
// Pakai: npx tsx scripts/stations/make-import-sql.mts <master.json> <folder-keluaran> [--withhold=STN-0344,STN-0388]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { parseStationFile } from "../../src/lib/geo/import-stations";

const [file, outDir, ...flags] = process.argv.slice(2);
if (!file || !outDir) { console.error("pemakaian: <master.json> <folder-keluaran> [--withhold=ID,ID]"); process.exit(1); }
const withhold = new Set((flags.find((f) => f.startsWith("--withhold="))?.slice(11) ?? "").split(",").filter(Boolean));
const SOURCE_ID = "f0168e88-0872-4e78-98d9-5d41b2c5d3c9"; // geographic_data_sources: "TrackKA Master Stasiun"
const CHUNK = Number(flags.find((f) => f.startsWith("--chunk="))?.slice(8) ?? 500);
const COMPACT = flags.includes("--compact"); // hilangkan nilai null/array kosong & singkat awalan URL (hasil identik di DB; lebih kecil untuk dikirim) // <= 1000 (batas fungsi) dan jauh di bawah batas 2 MB per panggilan SQL

const text = readFileSync(file, "utf8");
const raw = JSON.parse(text) as { versi: string; data: { id: string }[] };
const parsed = parseStationFile(text, "master.json");
const idByIdx = new Map(raw.data.map((x, i) => [i, x.id]));
let withheld = 0;
const rows = parsed.rows.map((r) => {
  const id = idByIdx.get(r.idx) ?? "";
  if (withhold.has(id) && r.lat != null) { withheld++; return { ...r, lat: null, lng: null, source_reference: `${r.source_reference} | koordinat-ditahan-admin: duplikat titik`.slice(0, 1000) }; }
  return r;
});
const fp = createHash("sha256").update(text).digest("hex");
const BATCH = `${fp.slice(0, 8)}-${fp.slice(8, 12)}-4${fp.slice(13, 16)}-a${fp.slice(17, 20)}-${fp.slice(20, 32)}`; // deterministik → ulang = batch sama
const fname = `master-stasiun-${raw.versi}`;
mkdirSync(outDir, { recursive: true });
const slim = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && !(Array.isArray(v) && !v.length)));
const J = (a: unknown[]) => {
  if (!COMPACT) return `$j$${JSON.stringify(a)}$j$::jsonb`;
  const t = JSON.stringify(a.map((x) => slim(x as Record<string, unknown>))).replaceAll("https://id.wikipedia.org/wiki/", "~W~").replaceAll("https://mapcarta.com/", "~M~");
  return `replace(replace($j$${t}$j$, '~W~', 'https://id.wikipedia.org/wiki/'), '~M~', 'https://mapcarta.com/')::jsonb`;
};
const esc = (s: string) => s.replace(/'/g, "''");
const w = (n: string, s: string) => writeFileSync(`${outDir}/${n}`, s);

w("00_pratinjau_read_only.sql", `-- READ-ONLY: p_commit=false. Tidak menulis apa pun.\n` + rows.reduce<string[]>((a, _, i) => i % CHUNK ? a : [...a, `select ${i / CHUNK + 1} as chunk, public.import_stations($j$${JSON.stringify(rows.slice(i, i + CHUNK))}$j$::jsonb, '${SOURCE_ID}'::uuid, null, false) as hasil;`], []).join("\n"));
w("01_buat_batch.sql", `-- Idempoten (id batch deterministik dari SHA-256 berkas ${fp.slice(0, 12)}…).\ninsert into public.geographic_import_batches (id, source_id, status, file_name)\nvalues ('${BATCH}', '${SOURCE_ID}', 'processing', '${esc(fname)}')\non conflict (id) do nothing;\nselect id, status, file_name from public.geographic_import_batches where id = '${BATCH}';`);
let n = 2;
for (let i = 0; i < rows.length; i += CHUNK, n++)
  w(`${String(n).padStart(2, "0")}_impor_chunk_${i / CHUNK + 1}.sql`, `-- Chunk ${i / CHUNK + 1}: baris ${i + 1}-${Math.min(i + CHUNK, rows.length)}. Hanya baris berstatus 'new' yang disisipkan; baris yang sudah ada TIDAK ditimpa. Aman diulang.\nselect public.import_stations(${J(rows.slice(i, i + CHUNK))}, '${SOURCE_ID}'::uuid, '${BATCH}'::uuid, true) as hasil;`);
w(`${String(n).padStart(2, "0")}_tutup_batch_dan_audit.sql`, `-- Jalankan SETELAH semua chunk berhasil.\nupdate public.geographic_import_batches set status='completed', completed_at=now(),\n  stats = jsonb_build_object('totalInput', ${parsed.totalInput}, 'valid', ${rows.length}, 'rejected', ${parsed.rejected.length}, 'withheldCoordinates', ${withheld}, 'duplicateCodesDropped', ${parsed.warnings.duplicateCodesDropped ?? 0}, 'via', 'sql')\nwhere id='${BATCH}' and status <> 'completed';\ninsert into public.audit_logs (action, entity_type, entity_id, metadata)\nselect 'import_stations_sql', 'geographic_import_batches', '${BATCH}', jsonb_build_object('file','${esc(fname)}','sha256','${fp}','rows',${rows.length},'note','diimpor lewat SQL (bukan Admin Web)')\nwhere not exists (select 1 from public.audit_logs where action='import_stations_sql' and entity_id='${BATCH}');\nselect status, stats from public.geographic_import_batches where id='${BATCH}';`);
console.log(JSON.stringify({ rows: rows.length, rejected: parsed.rejected.length, withheld, chunks: Math.ceil(rows.length / CHUNK), batch: BATCH, sha256: fp }));
