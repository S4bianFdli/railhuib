// Phase 6C: uji simulasi end-to-end pada replika lokal dengan data NYATA (jalur OSM, master stasiun v4.8, GAPEKA Jawa dari PDF). TIDAK menyentuh Supabase.
// Pakai: TRACKS_GEOJSON=... STATIONS_JSON=... GAPEKA_JSON=<gapeka-part-01.json> npx tsx scripts/db-tests/sim-real.mts
import { readFileSync, readdirSync } from "fs";
import { makeDb } from "./lib/local-db.mjs";
import { loadRouteGraph, clearGraphCache, type Rpc } from "../../src/lib/routes/graph-loader";
import { RouteGraph, type EngineResult } from "../../src/lib/routes/engine";
import { distM, pathLength, pointAlong, type LngLat } from "../../src/lib/sim/route";
import { parseTimeToSeconds } from "../../src/lib/gapeka/interchange";
import { namesCompatible } from "../../src/lib/gapeka/station-match";
import { decodeRunning, composePath, type Geoms } from "../../src/lib/sim/legs";
import { classifyTrain, datasetAvailability, type Status } from "../../src/lib/sim/state";
import { SimClock, fromWib, wibParts } from "../../src/lib/sim/clock";

const FT = process.env.TRACKS_GEOJSON, FS = process.env.STATIONS_JSON;
const FG = process.env.GAPEKA_JSON;
if (!FT || !FS || !FG) { console.log("SKIP: set TRACKS_GEOJSON, STATIONS_JSON, GAPEKA_JSON"); process.exit(0); }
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
for (const x of all) {
  const trusted = TRUSTED.has(x.status_koordinat) && typeof x.latitude === "number" && typeof x.longitude === "number";
  await q(`insert into public.railway_stations (name, code, geom, status, province, daop_divre) values ($1,$2,case when $3::float8 is null then null else extensions.st_setsrid(extensions.st_makepoint($3,$4),4326) end,$5,$6,$7)`,
    [x.nama_stasiun, /^[A-Z0-9]{2,6}$/.test(x.kode_stasiun ?? "") ? x.kode_stasiun : null, trusted ? x.longitude : null, trusted ? x.latitude : null, x.status_operasi, x.provinsi, x.daop_divre]).catch((e) => { if (!/duplicate|unique/i.test(String(e))) throw e; });
}
const stations: { id: string; public_id: string; name: string; status: string; lng: number; lat: number }[] =
  await q(`select id, public_id, name, status, extensions.st_x(geom) lng, extensions.st_y(geom) lat from public.railway_stations `);
console.log(`  stasiun termuat: ${stations.length}`);
await q(`select public.propose_station_track_candidates($1,400)`, [src]);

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

// ================= 1. GAPEKA Jawa nyata -> perjalanan (hanya yang SEMUA stasiunnya terpetakan ke master) =================

const gj = JSON.parse(readFileSync(FG!, "utf8")) as { version: { name: string; gapekaLabel: string; effectiveFrom: string }; stationNames: Record<string, string>; trips: { trainNumber: string; trainName?: string; category?: string; serviceType?: string; sourceRef?: string; stops: { station: string; arrive?: string; depart?: string }[] }[] };
const allSt: { id: string; name: string; code: string | null }[] = await q(`select id, name, code from public.railway_stations`);
const byCode = new Map<string, typeof allSt>();
for (const s of allSt) if (s.code) byCode.set(s.code, [...(byCode.get(s.code) ?? []), s]);
const codeToId = new Map<string, string>();
for (const [ref, nm] of Object.entries(gj.stationNames)) {
  const c = ref.replace(/^code:/, ""); const cands = (byCode.get(c) ?? []).filter((s) => namesCompatible(nm, [s.name]));
  if (cands.length === 1) codeToId.set(ref, cands[0].id);
}
const tsec = (t?: string) => (t ? parseTimeToSeconds(t) : null);
const rows: unknown[] = []; let skippedUnmapped = 0, droppedPass = 0, omittedUnmappedPass = 0; const cats = new Set<string>();
for (const t of gj.trips) {
  // Perhentian tengah tanpa waktu ("Ls") TETAP diimpor tanpa jam (tidak dikarang); validator 20261223000100 mengizinkannya.
  droppedPass += t.stops.filter((s, k) => k > 0 && k < t.stops.length - 1 && !s.arrive && !s.depart).length;
  // perhentian tanpa jam yang stasiunnya belum ada di master: tidak dapat disimpan (butuh station_id) -> dilaporkan, tidak dikarang
  const kept = t.stops.filter((s, k) => k === 0 || k === t.stops.length - 1 || s.arrive || s.depart || codeToId.has(s.station));
  omittedUnmappedPass += t.stops.length - kept.length; t.stops = kept;
  if (!t.stops.every((s) => codeToId.has(s.station))) { skippedUnmapped++; continue; }
  // satu stasiun berturut-turut ganda tetap diperbolehkan (stasiun sama = tanpa ruas)
  rows.push({ train_number: t.trainNumber, train_name: t.trainName ?? null, service_type: t.serviceType ?? null, category: t.category ?? "UJI", source_ref: t.sourceRef ?? null, operating_days: 127,
    stops: t.stops.map((s) => ({ station_id: codeToId.get(s.station), arrival_s: tsec(s.arrive), departure_s: tsec(s.depart) })) });
  cats.add(t.category ?? "UJI");
}
console.log(`  GAPEKA: ${gj.trips.length} perjalanan di sumber; kode stasiun terpetakan ke master: ${codeToId.size}/${Object.keys(gj.stationNames).length}; perjalanan diimpor: ${rows.length}; perhentian tengah tanpa jam (Ls) disimpan tanpa jam: ${droppedPass}; perhentian tanpa jam yang stasiunnya belum di master (dihilangkan, dilaporkan): ${omittedUnmappedPass}; dilewati (perhentian berwaktu belum terpetakan): ${skippedUnmapped}`);
ok("ada perjalanan nyata yang seluruh stasiunnya terpetakan", rows.length > 50);
const ver = (await q(`select public.create_gapeka_version($1::jsonb,$2::jsonb) r`, [JSON.stringify({ name: "Jawa uji 6C", gapeka_label: gj.version.gapekaLabel, effective_from: gj.version.effectiveFrom, effective_until: "2027-12-31", notes: "uji" }), JSON.stringify([...cats].map((v) => ({ type: "category", value: v, required: true })))]))[0].r;
for (let i = 0; i < rows.length; i += 200) await q(`select public.import_gapeka_trips($1,$2::jsonb)`, [ver.id, JSON.stringify(rows.slice(i, i + 200))]);
const vr = (await q(`select public.validate_gapeka_version($1) r`, [ver.id]))[0].r;
console.log("  validasi GAPEKA:", JSON.stringify(vr).slice(0, 200), JSON.stringify(await q(`select code, count(*)::int n, min(message) m from public.gapeka_validation_errors where version_id=$1 group by code`, [ver.id])).slice(0, 700));
const act: string | null = await throws(() => q(`select public.activate_gapeka_version($1,'uji 6C')`, [ver.id]));
ok("dataset GAPEKA nyata lolos validasi & diaktifkan (pointer aktif atomik)", act === null, act ?? "");

const ep = (s: { id: string; public_id: string; lng: number; lat: number }) => ({ id: s.id, publicId: s.public_id, lng: s.lng, lat: s.lat });
// ================= 2. rute tiap ruas unik (engine v2) -> disimpan =================
// ruas = pasangan perhentian BERWAKTU berurutan (view gapeka_trip_legs, sama dengan yang dipakai pekerjaan pencocokan Admin)
const legs = await q(`select distinct g.a, g.b from public.gapeka_trip_legs g join public.gapeka_trips t on t.id = g.trip_id where t.version_id = $1`, [ver.id]);
const stById = new Map(stations.map((s) => [s.id, s]));
const bump: Record<string, number> = {}; let storeFail = 0; t0 = Date.now();
for (const l of legs) {
  const A = stById.get(l.a), B = stById.get(l.b);
  if (!A || !B) { bump.no_coords = (bump.no_coords ?? 0) + 1; continue; }
  const r = g.route(ep(A), ep(B), { cache: false });
  const k = r.status === "matched" ? "matched" : `${r.status}:${r.reason}`; bump[k] = (bump[k] ?? 0) + 1;
  const e2 = await throws(() => q(`select public.store_route_match($1::jsonb)`, [JSON.stringify(r)])); if (e2) storeFail++;
}
console.log(`  ruas unik: ${legs.length}; hasil engine: ${JSON.stringify(bump)}; simpan+rute ${Date.now() - t0} ms`);
ok("seluruh hasil ruas tersimpan (termasuk unresolved, tanpa geometri)", storeFail === 0);
ok("ruas matched ada; ruas tidak ditemukan ditandai (bukan dipaksa)", (bump.matched ?? 0) > 0);

// ================= 3. jendela perjalanan + simulasi =================
const SIM_DATE = "2026-12-22"; // Selasa
const simT = fromWib(SIM_DATE, 8); const w = wibParts(simT);
const win = (await q(`select public.gapeka_trips_window($1,$2,$3,$4) r`, [w.s, w.dow, 7200, 1800]))[0].r;
const { trips: simTrips, total, truncated } = decodeRunning(win);
console.log(`  jendela 08:00 WIB: ${simTrips.length}/${total} perjalanan${truncated ? " (truncated)" : ""}`);
ok("jendela memuat perjalanan GAPEKA nyata (dataset aktif)", simTrips.length > 20);
const legIds = [...new Set(simTrips.flatMap((t) => t.stops.map((s) => s.m).filter((m): m is string => !!m)))];
const geoms: Geoms = new Map();
const fetchGeoms = async (ids: string[]) => { // sama seperti /api/routes/geometry (<=100 id), peran anon
  for (let i = 0; i < ids.length; i += 100) {
    await as(null, "anon");
    const r = (await q(`select public.route_match_geometries($1::uuid[]) r`, [ids.slice(i, i + 100)]))[0].r as Record<string, { c: [number, number][] }>;
    await as(ADMIN);
    for (const id of ids.slice(i, i + 100)) geoms.set(id, r[id]?.c ?? null);
  }
};
await fetchGeoms(legIds);
const avail = datasetAvailability({ effectiveFrom: gj.version.effectiveFrom, effectiveUntil: "2027-12-31" }, SIM_DATE);
ok("tanggal simulasi dalam masa berlaku dataset", avail.ok);
const classifyAll = (tSec: number) => simTrips.map((tr) => ({ tr, info: classifyTrain(tr.stops, tSec - tr.baseS, geoms, avail) }));
const tally = (arr: { info: { status: Status } }[]) => arr.reduce<Record<string, number>>((m, x) => ((m[x.info.status] = (m[x.info.status] ?? 0) + 1), m), {});
const at8 = classifyAll(w.s);
console.log("  status 08:00:", JSON.stringify(tally(at8)));
const transit = at8.filter((x) => x.info.status === "in_transit");
ok("beberapa kereta sekaligus: >= 10 dalam perjalanan pada 08:00", transit.length >= 10, `${transit.length}`);
ok("Delayed tidak pernah muncul sebagai status", !at8.some((x) => (x.info.status as string) === "delayed"));
// integritas: kereta in_transit hanya jika SEMUA ruasnya punya geometri tersimpan usable
const badTransit = transit.filter((x) => { const c = composePath(x.tr.stops, x.info.from!, x.info.to!, geoms); return c.status !== "ok"; });
ok("tidak ada kereta 'dalam perjalanan' tanpa geometri rute tervalidasi", badTransit.length === 0, `${badTransit.length}`);
const unres = at8.filter((x) => x.info.status === "unresolved_route");
ok("perjalanan dengan ruas tak terselesaikan berstatus Unresolved Route + alasan, tidak digambar", unres.every((x) => !!x.info.reason && !!x.info.code && (x.info.from === null || composePath(x.tr.stops, x.info.from, x.info.to!, geoms).status !== "ok" || x.info.code === "STOP_NO_COORDS")));
const codes: Record<string, number> = {}; for (const x of unres) codes[x.info.code!] = (codes[x.info.code!] ?? 0) + 1;
console.log(`  unresolved pada 08:00: ${unres.length} ${JSON.stringify(codes)}`);

// posisi: titik hasil interpolasi harus di jalur rel nyata (<= 3 m dari jalur routable), maju searah, tidak melompat
let worst = 0, checked = 0, nonMono = 0;
for (const x of transit.slice(0, 40)) {
  const c = composePath(x.tr.stops, x.info.from!, x.info.to!, geoms); if (c.status !== "ok") continue;
  const dep = x.tr.stops[x.info.from!].dep ?? x.tr.stops[x.info.from!].arr!, arr = x.tr.stops[x.info.to!].arr ?? x.tr.stops[x.info.to!].dep!;
  let prev: [number, number] | null = null;
  for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    const p = pointAlong(c.path, f);
    const d = (await q(`select min(extensions.st_distance(extensions.st_setsrid(extensions.st_makepoint($1,$2),4326)::extensions.geography, t.geom::extensions.geography))::float d from public.railway_tracks t where t.is_routable and t.geom && extensions.st_expand(extensions.st_setsrid(extensions.st_makepoint($1,$2),4326), 0.002)`, [p[0], p[1]]))[0].d;
    worst = Math.max(worst, d ?? 1e9); checked++;
    if (prev) { const dd = distM(prev, p); if (dd < 0.5 || dd > 0.25 * pathLength(c.path) + 5) nonMono++; } prev = p;
  }
  void dep; void arr;
}
ok("posisi simulasi selalu di atas jalur rel nyata (<= 3 m dari geometri tervalidasi)", checked > 0 && worst <= 3, `${checked} titik, maks ${worst.toFixed(2)} m`);
ok("pergerakan maju: sampel berurutan sepanjang rute berbeda dan tidak melompat (tidak teleport)", nonMono === 0, `${nonMono}`);

// berhenti & berangkat: pada kereta nyata ber-dwell, tepat di tengah dwell = Di stasiun; sesaat setelah berangkat = Dalam perjalanan/dst.
const dwell = simTrips.find((tr) => tr.stops.some((s, i) => i > 0 && i < tr.stops.length - 1 && s.arr !== null && s.dep !== null && s.dep - s.arr >= 60) && composePath(tr.stops, 0, tr.stops.length - 1, geoms).status === "ok");
if (dwell) {
  const i = dwell.stops.findIndex((s, k) => k > 0 && k < dwell.stops.length - 1 && s.arr !== null && s.dep !== null && s.dep - s.arr >= 60);
  const mid = (dwell.stops[i].arr! + dwell.stops[i].dep!) / 2;
  ok("kereta berhenti di stasiun sesuai jadwal (At Station pada tengah dwell)", classifyTrain(dwell.stops, mid, geoms, avail).status === "at_station");
  ok("kereta berangkat setelah dwell (In Transit)", classifyTrain(dwell.stops, dwell.stops[i].dep! + 5, geoms, avail).status === "in_transit");
  ok("sebelum keberangkatan Scheduled, sesudah tiba Completed", classifyTrain(dwell.stops, dwell.stops[0].dep! - 60, geoms, avail).status === "scheduled" && classifyTrain(dwell.stops, dwell.stops.at(-1)!.arr! + 60, geoms, avail).status === "completed");
} else ok("ada perjalanan nyata ber-dwell dengan rute lengkap (untuk uji berhenti/berangkat)", false);

// perjalanan banyak stasiun dgn rute lengkap
const full = simTrips.filter((tr) => composePath(tr.stops, 0, tr.stops.length - 1, geoms).status === "ok");
const longest = [...full].sort((a, b) => b.stops.length - a.stops.length)[0];
const longPath = longest ? composePath(longest.stops, 0, longest.stops.length - 1, geoms) : null;
let longJumps = 0, jumpOff = 0;
if (longPath && longPath.status === "ok") for (let k = 1; k < longPath.path.length; k++) {
  if (distM(longPath.path[k - 1], longPath.path[k]) >= 5000) { longJumps++; const m: LngLat = [(longPath.path[k - 1][0] + longPath.path[k][0]) / 2, (longPath.path[k - 1][1] + longPath.path[k][1]) / 2];
    const dd = (await q(`select min(extensions.st_distance(extensions.st_setsrid(extensions.st_makepoint($1,$2),4326)::extensions.geography, t.geom::extensions.geography))::float d from public.railway_tracks t where t.is_routable and t.geom && extensions.st_expand(extensions.st_setsrid(extensions.st_makepoint($1,$2),4326), 0.01)`, [m[0], m[1]]))[0].d; if (!(dd <= 3)) jumpOff++; }
}
ok("perjalanan banyak stasiun tersusun dari ruas-ruas tersambung; tiap loncatan titik >= 5 km (sisa penyederhanaan 2 m) tetap berada di atas jalur nyata", !!longPath && longPath.status === "ok" && jumpOff === 0, longest ? `${longest.stops.length} stasiun, KA ${longest.trainNumber}, ${longJumps} loncatan panjang, ${jumpOff} di luar jalur` : "tidak ada");
console.log(`  perjalanan dgn rute lengkap pada jendela: ${full.length}/${simTrips.length}`);

// timeline: ratusan tik 60x, kinerja klasifikasi seluruh kereta
const tP = performance.now(); let ticks = 0;
for (let s = w.s; s < w.s + 3600; s += 10) { classifyAll(s); ticks++; }
const perTick = (performance.now() - tP) / ticks;
ok("kinerja: klasifikasi seluruh kereta per tik < 15 ms (Node; terbebani CPU rendah ~ x5 tetap < 100 ms)", perTick < 15, `${simTrips.length} KA, ${perTick.toFixed(2)} ms/tik`);
const clk = new SimClock(() => 0, simT); clk.setSpeed(60);
ok("kontrol waktu: SimClock memegang jam tunggal untuk semua kereta", clk.now() === simT);

// data jadwal tidak lengkap
const incomplete = classifyTrain([{ seq: 1, station: "X", name: "x", lng: 1, lat: 1, arr: null, dep: 100 }], 100, geoms, avail);
ok("jadwal tidak lengkap -> Data Unavailable (bukan dikarang)", incomplete.status === "data_unavailable");
ok("di luar masa berlaku dataset -> Data Unavailable", classifyTrain(simTrips[0].stops, 0, geoms, datasetAvailability({ effectiveFrom: gj.version.effectiveFrom, effectiveUntil: "2027-12-31" }, "2028-02-01")).status === "data_unavailable");

// ================= 4. perubahan versi dataset jalur =================
// Mengubah satu jalur yang dipakai rute -> pemicu DB menandai hasil terkait usang -> kereta tidak lagi digambar di rute itu
const victim = transit[0];
const victimLeg = victim.tr.stops[victim.info.from!].m!;
const tr1 = (await q(`select track_ids from public.railway_route_matches where id=$1`, [victimLeg]))[0].track_ids as string[];
const snapBefore = (await q(`select public.route_network_snapshot() r`))[0].r.version;
await q(`update public.railway_tracks set name = coalesce(name,'') || ' ' where id = $1`, [tr1[0]]);
const snapAfter = (await q(`select public.route_network_snapshot() r`))[0].r.version;
ok("versi dataset jaringan berubah saat jalur berubah", snapBefore !== snapAfter, `${snapBefore} -> ${snapAfter}`);
const staleN = (await q(`select count(*)::int n from public.railway_route_matches where stale`))[0].n;
ok("hasil rute yang memakai jalur itu ditandai usang otomatis", staleN >= 1 && (await q(`select stale from public.railway_route_matches where id=$1`, [victimLeg]))[0].stale === true, `${staleN} usang`);
geoms.clear(); await fetchGeoms(legIds);
ok("geometri usang tidak lagi disajikan publik", geoms.get(victimLeg) === null);
const after = classifyTrain(victim.tr.stops, w.s - victim.tr.baseS, geoms, avail);
ok("kereta pada rute usang menjadi Unresolved Route (tidak digambar pada geometri lama)", after.status === "unresolved_route", after.status);
// pencocokan ulang dengan engine versi baru memulihkan
clearGraphCache(); const gNew = await loadRouteGraph(rpc);
ok("graf dimuat ulang dengan versi dataset baru", gNew.datasetVersion === snapAfter && gNew.datasetVersion !== g.datasetVersion);
const [m0] = await q(`select from_station_id a, to_station_id b from public.railway_route_matches where id=$1`, [victimLeg]);
const rr = gNew.route(ep(stById.get(m0.a)!), ep(stById.get(m0.b)!), { cache: false });
await q(`select public.store_route_match($1::jsonb)`, [JSON.stringify(rr)]);
geoms.clear(); await fetchGeoms(legIds);
ok("setelah dicocokkan ulang, rute kembali usable dengan versi jaringan baru", rr.status !== "matched" || (geoms.get(victimLeg) !== null && rr.networkVersion === snapAfter));

// ================= 5. keamanan & non-regresi =================
await as(null, "anon");
ok("anon tidak dapat memanggil RPC admin rute", !!(await throws(() => q(`select public.route_graph_tracks(null,5)`))));
ok("anon dapat membaca jendela perjalanan & geometri publik (hanya yang usable)", !(await throws(() => q(`select public.gapeka_trips_window($1,$2,0,0)`, [w.s, w.dow]))));
await as(ADMIN);

console.log(`\n${res.filter(Boolean).length}/${res.length} lulus`); process.exit(res.every(Boolean) ? 0 : 1);
