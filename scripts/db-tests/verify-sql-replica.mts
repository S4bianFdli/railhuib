// Menguji (di REPLIKA LOKAL, bukan production): SQL import stasiun hasil generator (idempoten) + seluruh skrip verifikasi dapat dieksekusi.
import { readFileSync, readdirSync } from "node:fs";
import { makeDb } from "./lib/local-db.mjs";
const dir = process.argv[2];
const { db } = await makeDb();
let fail = 0; const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fail++; };
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const SRC = (await db.query("select id from public.geographic_data_sources where name='TrackKA Master Stasiun'")).rows[0].id as string; // id di replika acak; di production f0168e88-…
const run = async (f: string) => (await db.exec(readFileSync(`${dir}/${f}`, "utf8").replaceAll("f0168e88-0872-4e78-98d9-5d41b2c5d3c9", SRC))).flatMap((r: { rows: unknown[] }) => r.rows);
const prev = await run(files[0]); // read-only: hanya pratinjau
const cnt = async () => Number((await db.query("select count(*)::int n from public.railway_stations")).rows[0].n);
ok((await cnt()) === 0, "pratinjau tidak menulis (0 stasiun)");
for (const f of files.slice(1)) await run(f);
const n1 = await cnt(); ok(n1 === 1070, `impor pertama: ${n1} stasiun`);
const coords = Number((await db.query("select count(*)::int n from public.railway_stations where geom is not null")).rows[0].n);
console.log("berkoordinat:", coords);
for (const f of files.slice(1)) await run(f);
ok((await cnt()) === 1070, "impor diulang: tetap 1070 (idempoten, tanpa duplikat)");
const b = (await db.query("select status, stats from public.geographic_import_batches")).rows; ok(b.length === 1 && b[0].status === "completed", "satu batch, completed");
ok(Number((await db.query("select count(*)::int n from public.audit_logs where action='import_stations_sql'")).rows[0].n) === 1, "audit log tepat 1 (tidak ganda saat diulang)");
// verifikasi: setiap pernyataan harus bisa dijalankan
const sql = readFileSync(new URL("../../supabase/verify/production-verification.sql", import.meta.url), "utf8");
const stmts = sql.split(/;\s*\n/).map((s) => s.replace(/^(\s*--.*\n)+/gm, "").trim()).filter(Boolean);
let ran = 0; for (const s of stmts) { try { await db.query(s); ran++; } catch (e) { ok(false, `verifikasi gagal: ${(e as Error).message.slice(0, 100)} :: ${s.slice(0, 80)}`); } }
ok(ran === stmts.length, `${ran}/${stmts.length} pernyataan verifikasi dapat dieksekusi`);
const j = (await db.query("select count(*)::int n from public.railway_stations where code is not null")).rows[0]; console.log("berkode:", j.n);
console.log(fail ? `${fail} GAGAL` : "semua lulus"); process.exit(fail ? 1 : 0);
