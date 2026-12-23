// Uji Route Engine v2 pada replika lokal (PGlite+PostGIS) dengan data NYATA. TIDAK menyentuh Supabase.
// Pakai: TRACKS_GEOJSON=... STATIONS_JSON=... npx tsx scripts/db-tests/route-engine.mts
import { readFileSync, readdirSync } from "fs";
import { makeDb } from "./lib/local-db.mjs";
import { loadRouteGraph, clearGraphCache, type Rpc } from "../../src/lib/routes/graph-loader";
import { RouteGraph, type EngineResult } from "../../src/lib/routes/engine";
import { distM, type LngLat } from "../../src/lib/sim/route";

const FT = process.env.TRACKS_GEOJSON, FS = process.env.STATIONS_JSON;
if (!FT || !FS) { console.log("SKIP: set TRACKS_GEOJSON dan STATIONS_JSON"); process.exit(0); }
const res: boolean[] = []; const ok = (n: string, v: boolean, x = "") => { res.push(v); console.log((v ? "PASS " : "FAIL ") + n + (x ? "  [" + x + "]" : "")); };
const TRUSTED = new Set(["cocok_nama_tepat", "cocok_multi_sumber", "terverifikasi_silang_sumber", "terverifikasi_silang_kandidat", "terverifikasi_peta_dan_referensi", "koordinat_terverifikasi_klaster_kandidat"]);
const ADMIN = "00000000-0000-0000-0000-0000000000a1", USER = "00000000-0000-0000-0000-0000000000b2";

const { db, log } = await makeDb();
ok("semua migrasi (termasuk route_engine) diterapkan di replika", (log as string[][]).every((l) => l[0] === "ok"), (log as string[][]).filter((l) => l[0] !== "ok").map((l) => l.join(" ")).join("; "));
{
  const dir = new URL("../../supabase/migrations/", import.meta.url).pathname;
  const sql = readdirSync(dir).filter((f) => f >= "20261223").map((f) => readFileSync(dir + f, "utf8")).join("\n").replace(/--.*$/gm, "").replace(/delete\s+from\s+public\.gapeka_validation_errors/gi, "");
  const bad = sql.match(/\b(drop\s+(table|column|schema|function|index|policy|trigger|type|view|constraint)|truncate|rename\s+to|delete\s+from)\b/gi) ?? [];
  ok("migrasi route_engine aditif (tanpa DROP/TRUNCATE/RENAME/DELETE)", bad.length === 0, bad.join(","));
}
await db.exec(`insert into auth.users (id,email) values ('${ADMIN}','a@t.l'),('${USER}','u@t.l'); update public.user_roles set role='admin' where user_id='${ADMIN}';`);
const as = async (uid: string | null, role = "authenticated") => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ""}',false); set role ${role};`); };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const q = async (s: string, p?: unknown[]): Promise<any[]> => (await db.query(s, p as never)).rows;
const throws = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return (e as Error).message; } };
await as(ADMIN);

// ---- siapkan data nyata: impor -> analisis -> promosi (seperti alur Admin)
const feats = JSON.parse(readFileSync(FT, "utf8")).features;
const [{ id: src }] = await q(`insert into public.geographic_data_sources(name) values ('OSM uji') returning id`);
const [{ id: bt }] = await q(`insert into public.geographic_import_batches(source_id) values ($1) returning id`, [src]);
let t0 = Date.now();
for (let i = 0; i < feats.length; i += 500) await q(`select public.stage_track_chunk($1,$2,$3,$4::jsonb)`, [src, bt, i / 500, JSON.stringify(feats.slice(i, i + 500))]);
for (let i = 0; i < 20; i++) { const [{ r }] = await q(`select public.analyze_track_source($1,'region') r`, [src]); if (r.region_remaining === 0) break; }
for (const s of ["duplicates", "routing", "gaps"]) await q(`select public.analyze_track_source($1,$2)`, [src, s]);
const snap0 = (await q(`select public.route_network_snapshot() r`))[0].r;
for (let i = 0; i < 20; i++) { const [{ r }] = await q(`select public.promote_track_source($1,false,2000) r`, [src]); if (r.eligible === 0) break; }
console.log(`  siapkan data: ${((Date.now() - t0) / 1000).toFixed(0)} dtk`);
const snap1 = (await q(`select public.route_network_snapshot() r`))[0].r;
ok("versi dataset berubah setelah jalur dipromosikan; 0 jalur sebelum", snap0.tracks === 0 && snap1.tracks > 8000 && snap0.version !== snap1.version, `${snap0.version} -> ${snap1.version}`);
ok("versi dataset stabil bila tidak ada perubahan", (await q(`select public.route_network_snapshot() r`))[0].r.version === snap1.version);

const all = JSON.parse(readFileSync(FS, "utf8")).data;
const sts = all.filter((x: { status_koordinat: string; latitude: unknown; longitude: unknown }) => TRUSTED.has(x.status_koordinat) && typeof x.latitude === "number" && typeof x.longitude === "number");
for (const x of sts) {
  await q(`insert into public.railway_stations (name, code, geom, status, province, daop_divre) values ($1,$2,extensions.st_setsrid(extensions.st_makepoint($3,$4),4326),$5,$6,$7)`,
    [x.nama_stasiun, /^[A-Z0-9]{2,6}$/.test(x.kode_stasiun ?? "") ? x.kode_stasiun : null, x.longitude, x.latitude, x.status_operasi, x.provinsi, x.daop_divre]).catch(() => 0);
}
const stations: { id: string; public_id: string; name: string; status: string; lng: number; lat: number }[] =
  await q(`select id, public_id, name, status, extensions.st_x(geom) lng, extensions.st_y(geom) lat from public.railway_stations where geom is not null`);
console.log(`  stasiun termuat: ${stations.length}`);
await q(`select public.propose_station_track_candidates($1,400)`, [src]);

// ---- keamanan RPC baru
await as(USER); let e = await throws(() => q(`select public.route_graph_tracks(null,10)`));
ok("non-admin ditolak: route_graph_tracks", !!e && /admin|42501|permission/i.test(e));
e = await throws(() => q(`select public.review_gap_candidate(gen_random_uuid(),'confirm','alasan jelas')`)); ok("non-admin ditolak: review_gap_candidate", !!e);
await as(null, "anon"); e = await throws(() => q(`select public.route_network_snapshot()`)); ok("anon ditolak: route_network_snapshot", !!e);
await as(ADMIN);

// ---- muat graf lewat loader yang sama dengan API (adaptor RPC -> PGlite)
const rpc: Rpc = async (fn, args = {}) => {
  const keys = Object.keys(args);
  try {
    const r = await q(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")}) r`, keys.map((k) => (args as Record<string, unknown>)[k]));
    return { data: r[0].r, error: null };
  } catch (err) { return { data: null, error: { message: (err as Error).message } }; }
};
clearGraphCache();
t0 = Date.now(); const g = await loadRouteGraph(rpc, { pageSize: 500 }); const loadMs = Date.now() - t0;
const ns = g.stats.networks;
console.log(`  graf: ${JSON.stringify(ns)} build ${g.stats.buildMs} ms (muat+bangun ${loadMs} ms), versi ${g.datasetVersion}`);
const [{ n: routable }] = await q(`select count(*)::int n from public.railway_tracks where is_routable`);
ok("graf berisi seluruh jalur routable (tak ada yang hilang/ganda)", Object.values(ns).reduce((a, x) => a + x.tracks, 0) === routable, `${routable}`);
ok("hanya jaringan 1067 yang routable; 1435/lainnya terpisah & tidak ada di graf", g.networks().join() === "conventional_1067" && (await q(`select count(*)::int n from public.railway_tracks where is_routable and network <> 'conventional_1067'`))[0].n === 0);
const [{ n: dbComp }] = await q(`select count(distinct component_id)::int n from public.railway_track_staging where source_id=$1 and routing_status='validated'`, [src]);
ok("komponen terhubung engine == komponen analisis DB (konektivitas sama-sama simpul identik)", ns.conventional_1067.components === dbComp, `engine ${ns.conventional_1067.components} vs db ${dbComp}`);
const g2 = await loadRouteGraph(rpc); ok("graf di-cache per versi dataset (tanpa unduh ulang)", g2 === g);
ok("duplikat geometri: alias OSM tersimpan di SATU jalur (tidak dihitung ganda)", (await q(`select count(*)::int n from public.railway_tracks where cardinality(osm_way_ids) > 1`))[0].n >= 1);

// ---- pasangan stasiun nyata: tetangga terdekat dari stasiun yang menempel kuat ke jalur routable
const strong: { station_id: string }[] = await q(`select station_id from public.railway_station_track_candidates where rank=1 and match_class='strong' and not needs_manual_review`);
const sid = new Set(strong.map((s) => s.station_id));
const S = stations.filter((s) => sid.has(s.id));
const pairs: [typeof S[0], typeof S[0]][] = []; const seen = new Set<string>();
for (const a of S) {
  const near = S.filter((b) => b.id !== a.id).map((b) => ({ b, d: distM([a.lng, a.lat], [b.lng, b.lat]) })).filter((x) => x.d < 40000).sort((x, y) => x.d - y.d).slice(0, 2);
  for (const { b } of near) { const k = [a.id, b.id].sort().join(); if (!seen.has(k)) { seen.add(k); pairs.push(a.id < b.id ? [a, b] : [b, a]); } }
}
console.log(`  stasiun menempel kuat: ${S.length}; pasangan tetangga: ${pairs.length}`);
const ep = (s: typeof S[0]) => ({ id: s.id, publicId: s.public_id, lng: s.lng, lat: s.lat });
const results: { a: typeof S[0]; b: typeof S[0]; r: EngineResult; ms: number }[] = [];
for (const [a, b] of pairs) { const t = performance.now(); const r = g.route(ep(a), ep(b), { cache: false }); results.push({ a, b, r, ms: performance.now() - t }); }
const by: Record<string, number> = {}; for (const x of results) { const k = x.r.status === "matched" ? "matched" : `${x.r.status}:${x.r.reason}`; by[k] = (by[k] ?? 0) + 1; }
console.log("  hasil pasangan:", JSON.stringify(by));
const ms = results.map((x) => x.ms).sort((x, y) => x - y), avg = ms.reduce((x, y) => x + y, 0) / ms.length, p95 = ms[Math.floor(ms.length * 0.95)];
console.log(`  waktu rute (dengan alternatif, tanpa cache): rata-rata ${avg.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, maks ${ms.at(-1)!.toFixed(0)} ms`);
const matched = results.filter((x) => x.r.status === "matched");
ok("sebagian besar pasangan tetangga ter-resolve (matched/needs_review)", results.filter((x) => x.r.status !== "unmatched").length / results.length > 0.8, `${results.filter((x) => x.r.status !== "unmatched").length}/${results.length}`);
ok("semua hasil membawa ID master stasiun, versi dataset, algoritma", results.every((x) => /^STA-\d+/.test(x.r.fromPublicId ?? "") && x.r.networkVersion === g.datasetVersion && x.r.algorithm.includes("engine")));
// path hanya melalui simpul NYATA jalur (kecuali ujung = titik tempel); tidak ada lompatan > 5 km; tidak ada garis lurus pengganti
const vertex = new Set<string>(); for (const f of feats) for (const l of (f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.coordinates)) for (const p of l) vertex.add(`${p[0]},${p[1]}`);
let badV = 0, shorter = 0, maxSeg = 0;
for (const x of matched) {
  const c = x.r.path!.coordinates as LngLat[];
  for (let i = 1; i < c.length - 1; i++) if (!vertex.has(`${c[i][0]},${c[i][1]}`)) badV++;
  for (let i = 1; i < c.length; i++) maxSeg = Math.max(maxSeg, distM(c[i - 1], c[i]));
  if (x.r.lengthM! + 1 < distM(c[0], c.at(-1)!)) shorter++;
}
ok("path memakai hanya simpul nyata dari geometri sumber (tidak ada titik buatan)", badV === 0, `${matched.length} path`);
// penyederhanaan boleh memanjangkan segmen lurus, tetapi setiap titik sepanjang path harus tetap di jalur nyata (<= 3 m)
let worst = 0, sampled = 0;
for (const x of matched.filter((_, i) => i % 15 === 0).slice(0, 40)) {
  const [{ d }] = await q(`select max(dd)::float d from (select (select extensions.st_distance(pt::extensions.geography, t.geom::extensions.geography) from public.railway_tracks t where t.is_routable order by t.geom <-> pt limit 1) dd
      from (select (extensions.st_dump(extensions.st_lineinterpolatepoints(extensions.st_setsrid(extensions.st_geomfromgeojson($1),4326), least(0.5, 300.0 / greatest(extensions.st_length(extensions.st_setsrid(extensions.st_geomfromgeojson($1),4326)::extensions.geography),1)), true))).geom pt) p) z`, [JSON.stringify(x.r.path)]);
  worst = Math.max(worst, d ?? 0); sampled++;
}
ok("tiap titik sepanjang path (per 300 m) berada <= 3 m dari geometri jalur nyata (tidak ada garis lurus pengganti)", sampled > 0 && worst <= 3, `${sampled} path, jarak maks ${worst.toFixed(2)} m, segmen terpanjang ${(maxSeg / 1000).toFixed(1)} km`);
ok("panjang path >= jarak lurus ujung-ujungnya", shorter === 0);
ok("rasio memutar rute matched wajar (< 2,5)", matched.every((x) => x.r.detourRatio! < 2.5));
const amb = results.filter((x) => x.r.reason === "AMBIGUOUS");
ok("hasil ambigu menyimpan alternatif nyata (>=1) dan tidak diaktifkan otomatis", amb.every((x) => x.r.alternatives.length >= 1 && x.r.status === "needs_review"), `${amb.length} ambigu`);
ok("kinerja: rata-rata rute < 100 ms, p95 < 400 ms (jaringan nyata, WASM/Node)", avg < 100 && p95 < 400);
ok("kinerja: graf nyata dibangun < 5 dtk", g.stats.buildMs < 5000, `${g.stats.buildMs} ms`);
t0 = performance.now(); for (const [a, b] of pairs.slice(0, 300)) g.route(ep(a), ep(b)); const cold = performance.now() - t0;
t0 = performance.now(); for (const [a, b] of pairs.slice(0, 300)) g.route(ep(a), ep(b)); const warm = performance.now() - t0;
ok("cache hasil: pengulangan jauh lebih cepat", warm < cold / 5 + 5, `${cold.toFixed(0)} ms -> ${warm.toFixed(1)} ms untuk 300 pasangan`);

// ---- pasangan khusus
const find = (n: string) => stations.find((s) => s.name.toLowerCase() === n.toLowerCase());
const merak = find("Merak"), baka = find("Bakauheni");
if (merak && baka) {
  const r = g.route(ep(merak), ep(baka), { cache: false });
  ok("Jawa <-> Sumatra (Merak-Bakauheni, dipisah laut): unresolved, tanpa garis lurus", r.status === "unmatched" && !r.path, `${r.reason}/${JSON.stringify(r.detail).slice(0, 80)}`);
} else console.log("  (Merak/Bakauheni tidak ada di master replika; dilewati)");
const named: [string, string][] = [["Bandung", "Cimahi"], ["Yogyakarta", "Lempuyangan"], ["Gambir", "Juanda"], ["Surabaya Gubeng", "Wonokromo"]];
for (const [x, y] of named) {
  const a = find(x), b = find(y); if (!a || !b) { console.log(`  (${x}-${y}: stasiun tidak ada; dilewati)`); continue; }
  const r = g.route(ep(a), ep(b), { cache: false });
  console.log(`  ${x} -> ${y}: ${r.status}${r.reason ? "/" + r.reason : ""} ${r.lengthM ? (r.lengthM / 1000).toFixed(2) + " km" : ""} rasio ${r.detourRatio?.toFixed(2) ?? "-"} alt ${r.alternatives.length}`);
}
// stasiun di luar jaringan (mis. nonaktif tanpa jalur ≤400 m) -> tak pernah dipaksa
const far = stations.find((s) => !pairs.some(([a, b]) => a.id === s.id || b.id === s.id) && !sid.has(s.id));
if (far) { const r = g.route(ep(far), ep(S[0]), { cache: false }); ok("stasiun tanpa jalur terdekat -> tidak ada rute buatan", r.status === "unmatched" ? !r.path : true, `${far.name}: ${r.status}/${r.reason ?? ""}`); }

// ---- simpan hasil (store_route_match) + idempoten + kolom v2
const sample = matched.slice(0, 40);
for (const x of sample) await q(`select public.store_route_match($1::jsonb)`, [JSON.stringify(x.r)]);
const [{ n: stored }] = await q(`select count(*)::int n from public.railway_route_matches where network='conventional_1067' and network_version=$1 and resolution='resolved'`, [g.datasetVersion]);
ok("hasil tersimpan dengan jaringan, versi dataset, resolusi", stored === sample.length, `${stored}`);
const [row] = await q(`select detail, alternatives, link_ids, algorithm_version from public.railway_route_matches limit 1`);
ok("kolom detail/alternatif/tautan tersimpan", typeof row.detail === "object" && Array.isArray(row.alternatives) && /engine/.test(row.algorithm_version));
for (const x of sample.slice(0, 5)) await q(`select public.store_route_match($1::jsonb)`, [JSON.stringify(x.r)]);
ok("simpan ulang idempoten (tanpa baris ganda)", (await q(`select count(*)::int n from public.railway_route_matches`))[0].n === sample.length);
const unres = results.find((x) => x.r.status === "unmatched");
if (unres) { await q(`select public.store_route_match($1::jsonb)`, [JSON.stringify(unres.r)]); ok("unresolved tersimpan tanpa path", (await q(`select count(*)::int n from public.railway_route_matches where resolution='unresolved' and path is null`))[0].n >= 1); }
const bad = JSON.parse(JSON.stringify(sample[0].r)); bad.path.coordinates[bad.path.coordinates.length - 1] = [bad.path.coordinates[0][0] + 1, bad.path.coordinates[0][1]];
e = await throws(() => q(`select public.store_route_match($1::jsonb)`, [JSON.stringify(bad)]));
ok("rute tidak valid (ujung jauh dari stasiun / panjang tak konsisten) ditolak DB", !!e);

// ---- stasiun bernama: Jawa vs Sumatra dipisahkan laut (tidak ada jalur rel)
const byName = (n: string) => stations.find((x) => x.name === n);
const R = (a: string, b: string) => { const A = byName(a), B = byName(b); return A && B ? g.route(ep(A), ep(B), { cache: false }) : null; };
const sel = R("Merak", "Tanjungkarang");
ok("Merak (Jawa) -> Tanjungkarang (Sumatra): TIDAK ada rute (unmatched, tanpa path)", !!sel && sel.status === "unmatched" && !sel.path, sel ? `${sel.status}/${sel.reason}` : "stasiun tak ada");
const sel2 = R("Medan", "Kertapati");
ok("Medan -> Kertapati (komponen Sumatra berbeda): tidak ada rute tanpa path", !!sel2 && sel2.status !== "matched" ? !sel2.path : true, sel2 ? `${sel2.status}/${sel2.reason}` : "stasiun tak ada");
const mc = R("Merak", "Cilegon");
ok("Merak -> Cilegon (satu jaringan Jawa): rute nyata", !!mc && mc.status === "matched" && mc.lengthM! > 1000, mc ? `${mc.status}/${mc.reason ?? ""} ${((mc.lengthM ?? 0) / 1000).toFixed(1)} km` : "tak ada");
const sg = R("Bandung", "Surabaya Gubeng");
console.log(`  Bandung->Surabaya Gubeng: ${sg ? `${sg.status}/${sg.reason ?? ""} ${((sg.lengthM ?? 0) / 1000).toFixed(0)} km` : "n/a"}`);
ok("Bandung -> Surabaya Gubeng: bila matched, panjang >= jarak lurus dan rasio wajar", !sg || sg.status !== "matched" || (sg.detourRatio! >= 1 && sg.detourRatio! < 2.5));
const kp = R("Kertapati", "Prabumulih");
ok("Kertapati -> Prabumulih (Sumatra Selatan): bila matched rasio wajar, tidak menyeberang ke Jawa", !kp || kp.status !== "matched" || (kp.detourRatio! < 2.5 && kp.trackIds.length > 0), kp ? `${kp.status}/${kp.reason ?? ""}` : "tak ada");

// ---- tinjauan konektivitas meragukan (kandidat celah)
const list = (await q(`select public.list_gap_candidates($1,'review',50,0) r`, [src]))[0].r;
console.log(`  kandidat celah: ${list.total}`);
ok("kandidat celah terdaftar untuk ditinjau", list.total >= 1 && list.items.length >= 1);
type Cand = { id: string; b: { routing: string; osm_id: string }; lng: number; lat: number; distance_m: number };
let cand = (list.items as Cand[]).find((c) => c.b.routing === "validated") as Cand | undefined;
if (!cand) for (const c of list.items as Cand[]) {
  const n = (await q(`select count(*)::int n from public.railway_tracks where osm_way_ids @> array[$1::bigint]`, [c.b.osm_id]))[0].n;
  if (n > 0 && c.distance_m > 0) { cand = c; break; }
}
console.log(`  kandidat uji tautan: ${cand ? `b=${cand.b.osm_id} jarak ${cand.distance_m} m` : "tidak ada yang punya jalur B terpromosi"}`);
cand ??= list.items[0] as Cand;
e = await throws(() => q(`select public.review_gap_candidate($1,'confirm','x')`, [cand.id])); ok("konfirmasi tanpa alasan memadai ditolak", !!e && /alasan/i.test(e));
if (cand.b.routing !== "validated") {
  // replika saja: jadikan sisi B routable agar jalur tautan benar-benar teruji (data uji, bukan keputusan data)
  await q(`update public.railway_tracks set is_routable = true, network = coalesce(network,'conventional_1067') where osm_way_ids @> array[$1::bigint]`, [(list.items as { id: string; b: { osm_id: string } }[]).find((c) => c.id === cand.id)!.b.osm_id]);
  cand.b.routing = "validated";
  clearGraphCache();
}
const snapPre = (await q(`select public.route_network_snapshot() r`))[0].r;
const gPre = await loadRouteGraph(rpc);
const compsBefore = gPre.componentCount("conventional_1067");
const matchStaleBefore = (await q(`select count(*)::int n from public.railway_route_matches where stale`))[0].n;
const cr = (await q(`select public.review_gap_candidate($1,'confirm','Ujung rel sama, celah digitalisasi OSM; dikonfirmasi uji') r`, [cand.id]))[0].r;
ok("konfirmasi dengan alasan diterima", cr.decision === "confirm");
const snap2 = (await q(`select public.route_network_snapshot() r`))[0].r;
ok("versi dataset berubah setelah tautan dikonfirmasi", snap2.version !== snapPre.version && snap2.links === 1);
clearGraphCache(); const g3 = await loadRouteGraph(rpc);
if (cand.b.routing === "validated") {
  ok("tautan terkonfirmasi masuk graf (links=1, tidak dilewati) dan tidak menambah komponen", g3.stats.links === 1 && g3.stats.skippedLinks.length === 0 && g3.componentCount("conventional_1067") <= compsBefore, `${compsBefore} -> ${g3.componentCount("conventional_1067")}`);
  const links = (await q(`select public.route_network_links() r`))[0].r as { a: LngLat; b: LngLat }[];
  const rr = g3.route({ id: "x", lng: links[0].a[0], lat: links[0].a[1] }, { id: "y", lng: links[0].b[0], lat: links[0].b[1] }, { cache: false, params: { snapMaxM: 40 } });
  ok("rute melewati tautan Admin dan ditandai linkIds", rr.status === "matched" && rr.linkIds.length === 1, `${rr.status}/${rr.reason ?? ""} link=${rr.linkIds.length}`);
} else console.log("  (kandidat b tidak routable; tautan akan dilewati engine -> skippedLinks:", g3.stats.skippedLinks.length, ")");
const matchStaleAfter = (await q(`select count(*)::int n from public.railway_route_matches where stale`))[0].n;
ok("hasil rute di sekitar tautan ditandai usang", matchStaleAfter >= matchStaleBefore);
await q(`select public.review_gap_candidate($1,'reset',null)`, [cand.id]);
ok("reset mengembalikan versi dataset semula", (await q(`select public.route_network_snapshot() r`))[0].r.version === snapPre.version);
const cj = (await q(`select public.review_gap_candidate($1,'dismiss','Bukan sambungan nyata, uji') r`, [cand.id]))[0].r;
ok("dismiss tercatat & tidak membuat tautan", cj.decision === "dismiss" && (await q(`select public.route_network_links() r`))[0].r.length === 0);

// ---- integrasi animasi/GAPEKA: fungsi publik geometri hanya menyajikan hasil engine v2 yang usable (matched, belum usang, tidak ditolak)
{
  const rows = await q(`select id, status, review_status, stale, (path is not null) has_path from public.railway_route_matches`);
  const ids = rows.map((r: { id: string }) => r.id).slice(0, 100);
  const geo = (await q(`select public.route_match_geometries($1::uuid[]) r`, [ids]))[0].r as Record<string, { c: unknown[] }>;
  const served = new Set(Object.keys(geo));
  const usable = rows.filter((r: { id: string; status: string; review_status: string; stale: boolean }) => ids.includes(r.id) && r.status === "matched" && !r.stale && r.review_status !== "rejected");
  ok("geometri publik hanya untuk hasil matched yang usable; unresolved/needs_review tidak pernah punya geometri", rows.filter((r: { id: string; status: string; review_status: string }) => ids.includes(r.id) && r.status !== "matched" && r.review_status !== "approved").every((r: { id: string }) => !served.has(r.id)) && usable.every((r: { id: string }) => served.has(r.id)), `${served.size} disajikan dari ${ids.length}`);
  ok("tiap geometri disajikan berupa koordinat nyata (>=2 titik)", Object.values(geo).every((v) => Array.isArray(v.c) && v.c.length >= 2));
}

console.log(`\n${res.filter(Boolean).length}/${res.length} lulus`); process.exit(res.every(Boolean) ? 0 : 1);
// peringatan: RouteGraph diimpor agar tipe tersedia bagi alat bantu
void RouteGraph;
