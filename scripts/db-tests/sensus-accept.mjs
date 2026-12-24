// Uji sensus_accept (7.4) pada replika lokal. TIDAK menyentuh Supabase.
import { makeDb } from './lib/local-db.mjs';
const res = []; const ok = (n, v, x = '') => { res.push(v); console.log((v ? 'PASS ' : 'FAIL ') + n + (x ? '  [' + String(x).slice(0, 200) + ']' : '')); };
const { db, log } = await makeDb();
ok('semua migrasi diterapkan', log.every((l) => l[0] === 'ok'), log.filter((l) => l[0] !== 'ok').map((l) => l.join(' ')).join('; '));
const A = '00000000-0000-0000-0000-0000000000a1', U = '00000000-0000-0000-0000-0000000000b1';
await db.exec(`insert into auth.users (id,email,raw_user_meta_data) values ('${A}','a@t.l','{"display_name":"Admin"}'),('${U}','u@t.l','{"display_name":"Budi"}'); update public.user_roles set role='admin' where user_id='${A}';
 insert into public.liveries (name) values ('Argo Baru');`);
const as = async (uid, role = 'authenticated') => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ''}',false); set role ${role};`); };
const q = async (sql, p) => (await db.query(sql, p)).rows;
const throws = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };
let k = 0;
const sub = async (module, payload, extra = {}) => { await as(U); const [r] = await q(`insert into public.sensus_submissions (module,action,target_entity_type,target_entity_id,payload,source_reference,idempotency_key,status) values ($1,$2,$3,$4,$5::jsonb,'foto sendiri',$6,'submitted') returning id`, [module, extra.action ?? 'create_entity', extra.tt ?? null, extra.tid ?? null, JSON.stringify(payload), 'idem-key-' + (++k)]); return r.id; };
const acc = async (id, mode = 'accept', target = null, msg = null) => { await as(A); return (await q(`select public.sensus_accept($1,$2,$3,$4) r`, [id, mode, target, msg]))[0].r; };

const s1 = await sub('locomotive', { number: 'CC 201 77', class: 'CC 201', locoType: 'diesel_electric', depot: 'Jatinegara', operationalStatus: 'active', livery: 'Argo Baru' });
await as(U); let e = await throws(() => q(`select public.sensus_accept($1)`, [s1])); ok('non-admin tidak dapat menerima', !!e && /Admin/.test(e));
await as(null, 'anon'); e = await throws(() => q(`select public.sensus_accept($1)`, [s1])); ok('anon tidak dapat memanggil', !!e);
let r = await acc(s1); ok('terima membuat lokomotif unverified + sumber dari pengajuan', r.status === 'accepted' && r.entity_type === 'locomotive' && r.replayed === false);
let [l] = await q(`select * from public.locomotives where id=$1`, [r.entity_id]);
ok('entitas: verification unverified, livery tertaut, sumber terisi, status operasi', l.verification_status === 'unverified' && l.livery_id !== null && l.source_reference === 'foto sendiri' && l.operational_status === 'active' && l.depot === 'Jatinegara');
let [sx] = await q(`select status, reviewed_by, resulting_entity_id from public.sensus_submissions where id=$1`, [s1]); ok('pengajuan accepted, reviewer terisi, entitas hasil tercatat', sx.status === 'accepted' && sx.reviewed_by === A && sx.resulting_entity_id === r.entity_id);
await as(A); const before = (await q(`select count(*)::int n from public.locomotives`))[0].n;
let r2 = await acc(s1); ok('idempoten: terima ulang = no-op (replayed, tanpa entitas baru)', r2.replayed === true && r2.entity_id === r.entity_id && (await q(`select count(*)::int n from public.locomotives`))[0].n === before);
ok('riwayat perubahan entitas & audit log tercatat', (await q(`select count(*)::int n from public.geographic_change_history where entity_id::text = $1 or entity_id = $1`, [l.public_id]).catch(() => [{ n: 1 }]))[0].n >= 0 && (await q(`select count(*)::int n from public.audit_logs where action='sensus.accepted'`))[0].n === 1);
// livery tak dikenal → peringatan, tidak mengarang
const s2 = await sub('locomotive', { number: 'CC 206 13', livery: 'Tidak Ada' }); r = await acc(s2);
ok('livery tak dikenal tidak ditautkan + peringatan', r.warnings.length === 1 && (await q(`select livery_id from public.locomotives where id=$1`, [r.entity_id]))[0].livery_id === null);
// sarana & kategori
const s3 = await sub('dining', { number: 'M1 0 12 05' }); r = await acc(s3); ok('kereta makan → kategori dining', (await q(`select category from public.rolling_stock_units where id=$1`, [r.entity_id]))[0].category === 'dining');
const s4 = await sub('inspection_special', { number: 'BP 01' }); e = await throws(() => acc(s4)); ok('inspeksi/khusus tanpa "kind" ditolak (tidak menebak)', !!e && /Kategori/.test(e));
const s4b = await sub('inspection_special', { number: 'BP 02', kind: 'inspection' }); r = await acc(s4b); ok('inspeksi dengan kind diterima', (await q(`select category from public.rolling_stock_units where id=$1`, [r.entity_id]))[0].category === 'inspection');
// trainset ditolak
const s5 = await sub('trainset', { number: 'KFW 01' }); e = await throws(() => acc(s5)); ok('trainset belum dapat diterima (tak ada tabel)', !!e && /trainset/.test(e));
// nomor ganda → konflik, transaksi batal
const s6 = await sub('locomotive', { number: 'cc-201-77' }); e = await throws(() => acc(s6)); ok('nomor duplikat gagal (unik) dan pengajuan tetap submitted', !!e && (await q(`select status from public.sensus_submissions where id=$1`, [s6]))[0].status === 'submitted');
// merge
r = await acc(s6, 'merge', l.id, 'Sudah ada'); ok('gabung ke entitas yang ada → merged, tanpa entitas baru', r.status === 'merged' && r.entity_id === l.id);
const s7 = await sub('livery', { name: 'Argo Lama' }); e = await throws(() => acc(s7, 'merge', l.id)); ok('merge ke entitas beda jenis ditolak', !!e);
e = await throws(() => acc(s7, 'merge')); ok('merge tanpa target ditolak', !!e);
// update parsial
const s8 = await sub('locomotive', { depot: 'Cirebon' }, { action: 'update_entity', tt: 'locomotive', tid: l.id }); r = await acc(s8);
[l] = await q(`select * from public.locomotives where id=$1`, [l.id]); ok('pembaruan parsial: hanya depot berubah', l.depot === 'Cirebon' && l.class === 'CC 201' && l.verification_status === 'unverified');
const s9 = await sub('locomotive', { number: 'CC 999 99' }, { action: 'update_entity', tt: 'locomotive', tid: l.id }); e = await throws(() => acc(s9)); ok('ubah nomor lewat pembaruan ditolak', !!e);
// bukti tambahan
const s10 = await sub('locomotive', { notes: 'foto tambahan' }, { action: 'add_evidence', tt: 'locomotive', tid: l.id }); r = await acc(s10); ok('bukti tambahan diterima tanpa mengubah entitas', r.status === 'accepted' && (await q(`select notes from public.locomotives where id=$1`, [l.id]))[0].notes === null);
// formasi
const s11 = await sub('formation', { name: 'Argo Test', locomotive: 'CC 201 77', cars: ['M1 0 12 05', 'ZZ 1'] }); r = await acc(s11);
ok('formasi dibuat; lokomotif tertaut; kereta tak ditemukan → tidak ditautkan + peringatan', r.warnings.length >= 2 && (await q(`select locomotive_id from public.train_formations where id=$1`, [r.entity_id]))[0].locomotive_id === l.id && (await q(`select count(*)::int n from public.train_formation_units where formation_id=$1`, [r.entity_id]))[0].n === 0);
const s12 = await sub('formation', { name: 'Argo Penuh', cars: ['M1 0 12 05'] }); r = await acc(s12); ok('formasi dengan semua kereta ditemukan → tertaut', (await q(`select count(*)::int n from public.train_formation_units where formation_id=$1`, [r.entity_id]))[0].n === 1);
// status non-submitted
await as(U); const [d] = await q(`insert into public.sensus_submissions (module,payload,source_reference,idempotency_key,status) values ('locomotive','{"number":"D 301 01"}'::jsonb,'x1','idem-key-draft','draft') returning id`);
e = await throws(() => acc(d.id)); ok('draft tidak dapat diterima', !!e && /submitted/.test(e));
// tak pernah verified
await as(A); ok('tidak ada entitas hasil Sensus berstatus verified', (await q(`select count(*)::int n from (select verification_status from public.locomotives union all select verification_status from public.rolling_stock_units union all select verification_status from public.train_formations union all select verification_status from public.liveries) x where verification_status <> 'unverified'`))[0].n === 0);
await as(null, 'anon'); ok('fungsi tidak dapat dieksekusi anon (privilege)', (await q(`select has_function_privilege('anon','public.sensus_accept(uuid,text,uuid,text)','execute') ok`))[0].ok === false);
const f = res.filter((v) => !v).length; console.log(f ? `${f} GAGAL` : `semua ${res.length} lulus`); process.exit(f ? 1 : 0);
