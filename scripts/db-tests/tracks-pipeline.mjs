// Uji pipeline jalur pada replika lokal (PGlite+PostGIS). TIDAK menyentuh Supabase.
// Pakai: TRACKS_GEOJSON=/path/file.geojson node scripts/db-tests/tracks-pipeline.mjs
import { readFileSync } from 'fs';
import { makeDb } from './lib/local-db.mjs';
const F = process.env.TRACKS_GEOJSON;
if (!F) { console.log('SKIP: set TRACKS_GEOJSON'); process.exit(0); }
const res = []; const ok = (n, v, x = '') => { res.push(v); console.log((v ? 'PASS ' : 'FAIL ') + n + (x ? '  [' + x + ']' : '')); };
const { db, log } = await makeDb();
ok('semua migrasi diterapkan di replika', log.every((l) => l[0] === 'ok'), log.filter((l) => l[0] !== 'ok').map((l) => l.join(' ')).join('; '));
// ---- validasi skema & migrasi aditif
import { readFileSync as rf, readdirSync } from 'fs';
{
  const dir = new URL('../../supabase/migrations/', import.meta.url).pathname;
  const mine = readdirSync(dir).filter((f) => f >= '20261222');
  const sql = mine.map((f) => rf(dir + f, 'utf8')).join('\n').replace(/--.*$/gm, '');
  const destructive = sql.match(/\b(drop\s+(table|column|schema|function|index|policy|trigger|type|view)|truncate|alter\s+table\s+\S+\s+drop|rename\s+to)\b(?!\s+if\s+exists\s+pg_temp)/gi) ?? [];
  const nonTemp = destructive.filter((d) => true);
  const dropsOutsideTemp = (sql.match(/drop\s+table\s+if\s+exists\s+(?!pg_temp\.)\S+/gi) ?? []).length + (sql.match(/\b(drop\s+(column|schema|function|index|policy|trigger|type|view)|truncate|rename\s+to)\b/gi) ?? []).length;
  ok('migrasi baru aditif: tanpa DROP/TRUNCATE/RENAME pada objek permanen (hanya tabel temp pg_temp)', dropsOutsideTemp === 0, `${mine.length} berkas`);
}
const ADMIN = '00000000-0000-0000-0000-0000000000a1', USER = '00000000-0000-0000-0000-0000000000b2';
await db.exec(`insert into auth.users (id,email) values ('${ADMIN}','a@t.l'),('${USER}','u@t.l');
  update public.user_roles set role='admin' where user_id='${ADMIN}';`);
const as = async (uid, role = 'authenticated') => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ''}',false); set role ${role};`); };
const q = async (sql, p) => (await db.query(sql, p)).rows;
const throws = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

const newTables = ['railway_track_staging', 'railway_track_import_chunks', 'railway_track_gap_candidates', 'railway_station_track_candidates', 'railway_region_boundaries'];
const rls = await q(`select relname, relrowsecurity from pg_class where relname = any($1::text[]) and relnamespace='public'::regnamespace`, [newTables]);
ok('RLS aktif pada semua tabel baru', rls.length === 5 && rls.every((r) => r.relrowsecurity));
const anonPriv = await q(`select t, has_table_privilege('anon', 'public.'||t, 'select') s from unnest($1::text[]) t`, [newTables.slice(0, 4)]);
ok('anon tidak punya akses ke staging/progres/celah/kandidat stasiun', anonPriv.every((r) => !r.s));
const fn = await q(`select p.proname, p.proconfig from pg_proc p where p.pronamespace in ('public'::regnamespace,'private'::regnamespace) and p.proname = any(array['stage_track_chunk','record_track_chunk_failure','analyze_track_source','review_track_staging','promote_track_source','unpromote_track_source','propose_station_track_candidates','track_staging_summary','track_components','track_normalize','track_region'])`);
ok('fungsi baru memakai search_path terkunci & bukan SECURITY DEFINER', fn.length === 11 && fn.every((f) => (f.proconfig ?? []).some((c) => c.startsWith('search_path='))) && (await q(`select count(*)::int n from pg_proc where proname = any(array['stage_track_chunk','analyze_track_source','promote_track_source']) and prosecdef`))[0].n === 0);
const idx = await q(`select count(*)::int n from pg_indexes where tablename='railway_track_staging' and indexdef ilike '%gist%'`);
ok('indeks spasial GiST pada staging', idx[0].n === 1);
const feats = JSON.parse(readFileSync(F, 'utf8')).features;
await as(ADMIN);
const [{ id: src }] = await q(`insert into public.geographic_data_sources (name,url,license,attribution) values ('OSM via GISGeeks (uji)','https://www.openstreetmap.org','ODbL 1.0','© OpenStreetMap contributors') returning id`);
const [{ id: batch }] = await q(`insert into public.geographic_import_batches (source_id,status,file_name) values ('${src}','processing','uji.geojson') returning id`);
if (!batch) throw new Error('batch');

// ---- keamanan
await as(USER); let e = await throws(() => q(`select public.stage_track_chunk($1,$2,0,'[]'::jsonb)`, [src, batch]));
ok('non-admin ditolak (stage_track_chunk)', !!e && /admin|permission|42501/i.test(e), e?.slice(0, 60));
await as(null, 'anon'); e = await throws(() => q(`select public.analyze_track_source($1)`, [src]));
ok('anon tidak dapat menjalankan analyze', !!e, e?.slice(0, 60));
e = await throws(() => q(`select count(*) from public.railway_track_staging`));
ok('anon tidak dapat membaca staging', !!e);
await as(ADMIN);

// ---- impor per potongan 500
const t0 = Date.now(); const CH = 500; const sums = { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }; let chunks = 0;
for (let i = 0; i < feats.length; i += CH) {
  const [{ r }] = await q(`select public.stage_track_chunk($1,$2,$3,$4::jsonb) r`, [src, batch, i / CH, JSON.stringify(feats.slice(i, i + CH))]);
  for (const k in sums) sums[k] += r[k]; chunks++;
}
console.log(`  impor ${feats.length} fitur / ${chunks} potongan: ${((Date.now() - t0) / 1000).toFixed(1)} dtk`, JSON.stringify(sums));
let [c] = await q(`select count(*)::int n, count(distinct osm_id)::int d from public.railway_track_staging where source_id=$1`, [src]);
ok('staging berisi semua fitur sumber (tidak ada yang hilang)', c.n === feats.length - sums.rejected && sums.inserted === c.n, JSON.stringify({ rows: c.n, src: feats.length, ...sums }));
ok('hanya fitur tak tersimpan yang ditolak (diharapkan 0 tak-terurai)', sums.rejected === 0);
[c] = await q(`select count(*)::int n from public.railway_track_import_chunks where batch_id=$1 and status='done'`, [batch]);
ok('progres per potongan tercatat', c.n === chunks, `${c.n}/${chunks}`);

// ---- idempoten
let un = 0; for (let i = 0; i < feats.length; i += CH) { const [{ r }] = await q(`select public.stage_track_chunk($1,$2,$3,$4::jsonb) r`, [src, batch, i / CH, JSON.stringify(feats.slice(i, i + CH))]); un += r.unchanged; if (r.inserted || r.updated) un = -1e9; }
[c] = await q(`select count(*)::int n from public.railway_track_staging where source_id=$1`, [src]);
ok('impor ulang (retry) idempoten: tanpa baris baru/berubah', un === feats.length && c.n === feats.length, `unchanged=${un}`);
// perubahan isi -> update, bukan duplikat
const mod = JSON.parse(JSON.stringify(feats.slice(0, 3))); mod[0].properties.name = 'DIUBAH';
let [{ r: ur }] = await q(`select public.stage_track_chunk($1,$2,900,$3::jsonb) r`, [src, batch, JSON.stringify(mod)]);
ok('fitur berubah di-update (bukan dobel)', ur.updated === 1 && ur.unchanged === 2 && ur.inserted === 0, JSON.stringify(ur));
await q(`select public.stage_track_chunk($1,$2,901,$3::jsonb)`, [src, batch, JSON.stringify(feats.slice(0, 3))]);
// ---- kegagalan satu potongan tidak merusak yang lain
const before = (await q(`select count(*)::int n from public.railway_track_staging where source_id=$1`, [src]))[0].n;
e = await throws(() => q(`select public.stage_track_chunk($1,$2,950,$3::jsonb)`, [src, batch, JSON.stringify(feats.slice(0, 501))]));
ok('potongan >500 ditolak', !!e && /500/.test(e));
await q(`select public.record_track_chunk_failure($1,950,$2)`, [batch, e]);
const [fl] = await q(`select status from public.railway_track_import_chunks where batch_id=$1 and chunk_no=950`, [batch]);
const after = (await q(`select count(*)::int n from public.railway_track_staging where source_id=$1`, [src]))[0].n;
ok('kegagalan satu potongan dicatat; data lain utuh', fl.status === 'failed' && after === before);
const bad = [{ type: 'Feature', properties: { osm_id: 1, railway: 'rail', railway_group: 'operating' }, geometry: { type: 'Point', coordinates: [1, 1] } },
  { type: 'Feature', properties: { osm_id: null }, geometry: null }, feats[5], feats[5]];
[{ r: ur }] = await q(`select public.stage_track_chunk($1,$2,951,$3::jsonb) r`, [src, batch, JSON.stringify(bad)]);
ok('fitur rusak ditolak dengan alasan, sisanya diproses', ur.rejected === 3 && ur.unchanged === 1, JSON.stringify(ur));

// ---- analisis
// analisis per langkah (tiap panggilan RPC harus singkat)
let an, maxStep = 0; const stepT = {};
const step = async (s) => { const t1 = Date.now(); const [{ r }] = await q(`select public.analyze_track_source($1,$2) r`, [src, s]); const d = (Date.now() - t1) / 1000; stepT[s] = (stepT[s] ?? 0) + d; maxStep = Math.max(maxStep, d); return r; };
for (let i = 0; i < 20; i++) { const r = await step('region'); if (r.region_remaining === 0) break; }
await step('duplicates'); await step('routing'); an = await step('gaps');
console.log(`  analyze per langkah (dtk, replika WASM): ${JSON.stringify(stepT)}; terlama satu panggilan ${maxStep.toFixed(1)}`, JSON.stringify(an));
e = await throws(() => q(`select public.analyze_track_source($1,'bogus')`, [src])); ok('langkah analisis tak dikenal ditolak', !!e);
const cnt = async (w) => (await q(`select count(*)::int n from public.railway_track_staging where source_id=$1 and ${w}`, [src]))[0].n;
ok('kelompok operating/inactive/other utuh di staging', (await cnt(`railway_group='operating'`)) === 14838 && (await cnt(`railway_group='inactive'`)) === 2747 && (await cnt(`railway_group='other'`)) === 156);
ok('region berasal dari geometri: tidak ada "boundary zone"', (await cnt(`region is null`)) < 60 && (await q(`select count(*)::int n from public.railway_track_staging where source_id=$1 and raw_properties->>'railhub_region' like 'Jawa-S%' and region is not null`, [src]))[0].n > 500);
console.log('  region:', JSON.stringify(await q(`select region, region_status, count(*)::int n from public.railway_track_staging where source_id=$1 group by 1,2 order by 1,2`, [src])));
ok('rute feri (OSM 573010068) ditolak', (await cnt(`osm_id=573010068 and validation_status='rejected' and 'IMPOSSIBLE_SEGMENT'=any(issues)`)) === 1);
console.log('  routing:', JSON.stringify(await q(`select routing_status, count(*)::int n from public.railway_track_staging where source_id=$1 group by 1 order by 1`, [src])));
console.log('  alasan non-validated:', JSON.stringify(await q(`select routing_reasons[1] r, count(*)::int n from public.railway_track_staging where source_id=$1 and routing_status in ('needs_review') group by 1 order by 2 desc limit 8`, [src])));
ok('tidak ada baris yang tersisa not_evaluated', (await cnt(`routing_status='not_evaluated'`)) === 0);
ok('gauge kosong TIDAK otomatis valid (needs_review GAUGE_UNKNOWN)', (await cnt(`railway_group='operating' and railway_class='rail' and gauge_status='unknown' and infra_class in ('main','branch','crossover') and routing_status='needs_review'`)) > 0 && (await cnt(`gauge_status<>'known' and routing_status='validated'`)) === 0);
ok('gauge 1435 disimpan sebagai jaringan terpisah, tidak dibuang & tidak dilalui', (await cnt(`network='standard_1435'`)) > 400 && (await cnt(`network='standard_1435' and routing_status='validated'`)) === 0);
ok('siding/yard/industrial/tourist/light_rail tidak pernah validated', (await cnt(`infra_class not in ('main','branch','crossover') and routing_status='validated'`)) === 0);
ok('inactive/other tidak pernah validated', (await cnt(`railway_group<>'operating' and routing_status='validated'`)) === 0);
const dup = await q(`select geom_key, count(*)::int n, min(osm_id) c, array_agg(osm_id order by osm_id) ids, count(*) filter (where routing_status='validated')::int v from public.railway_track_staging where source_id=$1 and validation_status<>'rejected' group by 1 having count(*)>1`, [src]);
ok('6 pasang geometri identik dikenali; maksimal 1 yang dilalui per grup (tanpa double count)', dup.length === 6 && dup.every((d) => d.n === 2 && d.v <= 1), `${dup.length} grup`);
ok('semua OSM ID duplikat tetap tersimpan di staging', (await cnt(`osm_id = any($2::bigint[])`.replace('$2', `array[${dup.flatMap((d) => d.ids).join(',')}]::bigint[]`))) === 12);
ok('komponen validated: Jawa satu jaringan besar', (await q(`select max(component_size)::int m from public.railway_track_staging where source_id=$1 and routing_status='validated'`, [src]))[0].m > 6000);
console.log('  komponen validated (id,ukuran,wilayah):', JSON.stringify(await q(`select component_id c, component_size s, min(region) r from public.railway_track_staging where source_id=$1 and routing_status='validated' group by 1,2 order by 2 desc limit 8`, [src])));
console.log('  gap candidates:', an.gap_candidates);

// ---- tinjauan Admin
const [gu] = await q(`select id from public.railway_track_staging where source_id=$1 and routing_status='needs_review' and routing_reasons[1]='GAUGE_UNKNOWN' limit 1`, [src]);
e = await throws(() => q(`select public.review_track_staging(array['${gu.id}']::uuid[],'approve','')`));
ok('review wajib catatan alasan', !!e);
await q(`select public.review_track_staging(array['${gu.id}']::uuid[],'approve','gauge dikonfirmasi lapangan (uji)')`);
await step('routing');
const [rv] = await q(`select routing_status, review_status from public.railway_track_staging where id='${gu.id}'`);
ok('keputusan Admin dipertahankan setelah analisis ulang', rv.routing_status === 'validated' && rv.review_status === 'approved');
await q(`select public.review_track_staging(array['${gu.id}']::uuid[],'reset',null)`); await step('routing'); await step('gaps');
// routing dipecah a/b/c (agar tiap panggilan < 8 dtk di production): hasil harus identik dengan 'routing' utuh
const sig = async () => (await q(`select md5(string_agg(osm_id::text || routing_status || array_to_string(routing_reasons, ','), '|' order by osm_id)) h, count(*) filter (where routing_status='validated')::int v, coalesce(sum(component_size) filter (where routing_status='validated'),0)::bigint cs from public.railway_track_staging where source_id=$1`, [src]))[0];
const whole = await sig();
for (const s2 of ['routing_a', 'routing_b', 'routing_c']) await step(s2);
const parts = await sig();
ok('routing_a+b+c menghasilkan status & alasan identik dengan routing utuh', whole.h === parts.h && whole.v === parts.v && String(whole.cs) === String(parts.cs), `${whole.v} vs ${parts.v}`);
ok('routing_b tanpa routing_a tidak merusak data (idempoten)', await (async () => { await step('routing_b'); await step('routing_c'); const x = await sig(); return x.h === whole.h; })());

// ---- promosi: dry-run, rollback, nyata
const [{ r: dry }] = await q(`select public.promote_track_source($1,true) r`, [src]);
[c] = await q(`select count(*)::int n from public.railway_tracks`);
ok('dry-run tidak menulis', c.n === 0 && dry.promoted === 0, JSON.stringify(dry));
await db.exec('begin'); const [{ r: pr0 }] = await q(`select public.promote_track_source($1,false,2000) r`, [src]); await db.exec('rollback');
[c] = await q(`select count(*)::int n from public.railway_tracks`);
const [pc] = await q(`select count(*)::int n from public.railway_track_staging where promoted_at is not null`);
ok('rollback membatalkan promosi sepenuhnya', c.n === 0 && pc.n === 0 && pr0.promoted === 2000, JSON.stringify(pr0));
await as(USER); e = await throws(() => q(`select public.promote_track_source($1,false,2000)`, [src]));
ok('non-admin tak dapat promosi', !!e); await as(ADMIN);
// promosi bertahap (<=2000 per panggilan, tiap panggilan = satu transaksi)
const pr = { promoted: 0, promoted_routable: 0 }; let calls = 0, maxP = 0;
for (;;) { const t1 = Date.now(); const [{ r }] = await q(`select public.promote_track_source($1,false,2000) r`, [src]); maxP = Math.max(maxP, (Date.now() - t1) / 1000); calls++;
  pr.promoted += r.promoted; pr.promoted_routable += r.promoted_routable; if (r.eligible === 0 || calls > 20) break; }
console.log(`  promosi: ${JSON.stringify(pr)} dalam ${calls} panggilan, terlama ${maxP.toFixed(1)} dtk`);
const [t1] = await q(`select count(*)::int n, count(*) filter (where is_routable)::int r from public.railway_tracks`);
const [v1] = await q(`select count(*)::int n from public.railway_track_staging where source_id=$1 and routing_status='validated' and canonical_osm_id=osm_id`, [src]);
ok('is_routable hanya untuk segmen validated (jumlah sama)', t1.r === v1.n && t1.r === pr.promoted_routable, `${t1.r} vs ${v1.n}`);
ok('hanya operating yang dipromosikan (inactive/other tidak masuk tabel aktif)', t1.n === pr.promoted && (await q(`select count(*)::int n from public.railway_tracks t join public.railway_track_staging s on s.id=t.staging_id where s.railway_group<>'operating'`))[0].n === 0);
ok('geometri duplikat: satu baris aktif, semua OSM ID sumber tersimpan', (await q(`select count(*)::int n from public.railway_tracks where cardinality(osm_way_ids)=2`))[0].n === 6 && (await q(`select count(*)::int n from public.railway_tracks where jsonb_array_length(source_attributes)=cardinality(osm_way_ids)`))[0].n === t1.n);
ok('semua staging operating terhubung ke track (alias mengikuti canonical)', (await cnt(`railway_group='operating' and validation_status<>'rejected' and promoted_track_id is null`)) === 0);
const [{ r: pr2 }] = await q(`select public.promote_track_source($1,false,2000) r`, [src]);
[c] = await q(`select count(*)::int n from public.railway_tracks`);
ok('promosi ulang idempoten', pr2.promoted === 0 && c.n === t1.n, JSON.stringify(pr2));
// RLS publik
await as(null, 'anon'); [c] = await q(`select count(*)::int n from public.railway_tracks`); ok('anon dapat membaca track aktif (peta publik), bukan staging', c.n === t1.n);
await as(ADMIN);
// graf routing hanya is_routable
const [{ r: bb }] = await q(`select public.tracks_in_bbox(94,-12,116,7,50000) r`);
ok('tracks_in_bbox hanya mengembalikan is_routable', bb.count === t1.r && !bb.truncated, `${bb.count}`);
// atribut & atribusi
const [at] = await q(`select count(*) filter (where operator is not null)::int o, count(*) filter (where max_speed_kmh is not null)::int m, count(*) filter (where length_m>0)::int l from public.railway_tracks`);
ok('atribut ternormalisasi & panjang tersimpan', at.l === t1.n && at.o > 0 && at.m > 0, JSON.stringify(at));
const [sa] = await q(`select license, attribution from public.geographic_data_sources where id=$1`, [src]); ok('atribusi OSM tersimpan di sumber', sa.license.includes('ODbL') && sa.attribution.includes('OpenStreetMap'));
// batalkan promosi
await q(`select public.unpromote_track_source($1,true)`, [src]); [c] = await q(`select count(*)::int n from public.railway_tracks`);
ok('unpromote mengembalikan tabel aktif ke kosong, staging tetap utuh', c.n === 0 && (await cnt(`promoted_at is not null`)) === 0 && (await cnt(`true`)) === feats.length);
console.log(`\n${res.filter(Boolean).length}/${res.length} lulus`); process.exit(res.every(Boolean) ? 0 : 1);
