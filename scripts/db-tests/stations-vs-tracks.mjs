// Kandidat penempelan stasiun -> jalur pada replika lokal (TIDAK menyentuh Supabase). Koordinat stasiun tidak boleh berubah.
// Pakai: TRACKS_GEOJSON=... STATIONS_JSON=... node scripts/db-tests/stations-vs-tracks.mjs
import { readFileSync } from 'fs';
import { makeDb } from './lib/local-db.mjs';
const FT = process.env.TRACKS_GEOJSON, FS = process.env.STATIONS_JSON;
if (!FT || !FS) { console.log('SKIP: set TRACKS_GEOJSON dan STATIONS_JSON'); process.exit(0); }
const res = []; const ok = (n, v, x = '') => { res.push(v); console.log((v ? 'PASS ' : 'FAIL ') + n + (x ? '  [' + x + ']' : '')); };
const TRUSTED = new Set(['cocok_nama_tepat', 'cocok_multi_sumber', 'terverifikasi_silang_sumber', 'terverifikasi_silang_kandidat', 'terverifikasi_peta_dan_referensi', 'koordinat_terverifikasi_klaster_kandidat']);
const { db } = await makeDb(); const A = '00000000-0000-0000-0000-0000000000a1';
await db.exec(`insert into auth.users (id,email) values ('${A}','a@t.l'); update public.user_roles set role='admin' where user_id='${A}'; set role authenticated; select set_config('request.jwt.claim.sub','${A}',false);`);
const q = async (s, p) => (await db.query(s, p)).rows;
const feats = JSON.parse(readFileSync(FT, 'utf8')).features;
const [{ id: src }] = await q(`insert into public.geographic_data_sources(name) values ('OSM uji') returning id`);
const [{ id: b }] = await q(`insert into public.geographic_import_batches(source_id) values ($1) returning id`, [src]);
for (let i = 0; i < feats.length; i += 500) await q(`select public.stage_track_chunk($1,$2,$3,$4::jsonb)`, [src, b, i / 500, JSON.stringify(feats.slice(i, i + 500))]);
for (let i = 0; i < 20; i++) { const [{ r }] = await q(`select public.analyze_track_source($1,'region') r`, [src]); if (r.region_remaining === 0) break; }
for (const s of ['duplicates', 'routing', 'gaps']) await q(`select public.analyze_track_source($1,$2)`, [src, s]);
const all = JSON.parse(readFileSync(FS, 'utf8')).data;
const st = all.filter((x) => TRUSTED.has(x.status_koordinat) && typeof x.latitude === 'number' && typeof x.longitude === 'number');
let n = 0; for (const x of st) { await q(`insert into public.railway_stations (name, code, geom, status, province, daop_divre) values ($1,$2,extensions.st_setsrid(extensions.st_makepoint($3,$4),4326),$5,$6,$7)`, [x.nama_stasiun, /^[A-Z0-9]{2,6}$/.test(x.kode_stasiun ?? '') ? x.kode_stasiun : null, x.longitude, x.latitude, x.status_operasi, x.provinsi, x.daop_divre]).then(() => n++).catch(() => {}); }
console.log(`  stasiun termuat di replika: ${n} dari ${all.length} (koordinat terpercaya: ${st.length})`);
const before = (await q(`select md5(string_agg(extensions.st_astext(geom), ',' order by id)) h from public.railway_stations`))[0].h;
const t0 = Date.now(); const [{ r }] = await q(`select public.propose_station_track_candidates($1,400) r`, [src]);
console.log(`  propose: ${((Date.now() - t0) / 1000).toFixed(1)} dtk`, JSON.stringify(r));
const after = (await q(`select md5(string_agg(extensions.st_astext(geom), ',' order by id)) h from public.railway_stations`))[0].h;
ok('koordinat asli stasiun TIDAK berubah', before === after);
const top = await q(`select match_class, needs_manual_review nr, count(*)::int n from public.railway_station_track_candidates where rank=1 group by 1,2 order by 1,2`);
console.log('  peringkat 1:', JSON.stringify(top));
ok('setiap stasiun terhitung: dengan kandidat + tanpa kandidat = total', r.with_candidates + r.without_candidates === r.stations_with_coords);
const strong = top.filter((t) => t.match_class === 'strong' && !t.nr).reduce((a, t) => a + t.n, 0);
ok('kandidat kuat otomatis hanya bila ≤50 m, track validated, tunggal', (await q(`select count(*)::int n from public.railway_station_track_candidates c join public.railway_track_staging s on s.id=c.staging_id where c.rank=1 and not c.needs_manual_review and (c.distance_m>50 or s.routing_status<>'validated' or 'AMBIGUOUS_COMPONENTS'=any(c.flags))`))[0].n === 0, `${strong} stasiun`);
ok('semua kandidat berstatus proposed (belum dikonfirmasi)', (await q(`select count(*)::int n from public.railway_station_track_candidates where status<>'proposed'`))[0].n === 0);
console.log('  bendera peringkat 1:', JSON.stringify(await q(`select f, count(*)::int n from public.railway_station_track_candidates c, unnest(case when cardinality(c.flags)=0 then array['(none)'] else c.flags end) f where c.rank=1 group by 1 order by 2 desc`)));
const [m] = await q(`select count(*)::int n from public.railway_station_track_candidates where rank=1 and needs_manual_review`);
ok('hasil ambigu/jauh ditandai butuh pemeriksaan manual', m.n > 0, `${m.n} stasiun`);
const unmatched = await q(`select s.name, s.status from public.railway_stations s where s.geom is not null and not exists (select 1 from public.railway_station_track_candidates c where c.station_id=s.id) order by s.status, s.name`);
console.log('  tanpa kandidat ≤400 m:', unmatched.length, JSON.stringify(unmatched.reduce((a, u) => (a[u.status] = (a[u.status] ?? 0) + 1, a), {})));
console.log('  contoh beroperasi tanpa kandidat:', unmatched.filter((u) => /^Beroperasi/.test(u.status)).slice(0, 12).map((u) => u.name).join(', '));
const [i2] = await q(`select count(*)::int n from public.railway_station_track_candidates`); await q(`select public.propose_station_track_candidates($1,400)`, [src]);
ok('propose ulang idempoten', (await q(`select count(*)::int n from public.railway_station_track_candidates`))[0].n === i2.n);
console.log(`\n${res.filter(Boolean).length}/${res.length} lulus`); process.exit(res.every(Boolean) ? 0 : 1);
