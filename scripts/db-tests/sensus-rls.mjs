// Uji skema + RLS + penjaga Sensus (tahap 7.1) pada replika lokal. TIDAK menyentuh Supabase.
import { readFileSync, readdirSync } from 'fs';
import { makeDb } from './lib/local-db.mjs';
const res = []; const ok = (n, v, x = '') => { res.push(v); console.log((v ? 'PASS ' : 'FAIL ') + n + (x ? '  [' + x + ']' : '')); };
const { db, log } = await makeDb();
ok('semua migrasi diterapkan di replika', log.every((l) => l[0] === 'ok'), log.filter((l) => l[0] !== 'ok').map((l) => l.join(' ')).join('; '));
{ const f = new URL('../../supabase/migrations/20261224000000_sensus_core.sql', import.meta.url).pathname;
  const sql = readFileSync(f, 'utf8').replace(/--.*$/gm, '');
  ok('migrasi Sensus aditif (tanpa DROP/TRUNCATE/RENAME/ALTER..DROP)', !/\b(drop\s|truncate|rename\s+to|alter\s+table\s+\S+\s+drop)\b/i.test(sql)); }
const A = '00000000-0000-0000-0000-0000000000a1', U1 = '00000000-0000-0000-0000-0000000000b1', U2 = '00000000-0000-0000-0000-0000000000b2', U3 = '00000000-0000-0000-0000-0000000000b3', U4 = '00000000-0000-0000-0000-0000000000b4';
await db.exec(`insert into auth.users (id,email,raw_user_meta_data) values ('${A}','a@t.l','{"display_name":"Admin"}'),('${U1}','u1@t.l','{"display_name":"Budi"}'),('${U2}','u2@t.l','{"display_name":"Sari"}'),('${U3}','u3@t.l','{}'),('${U4}','u4@t.l','{}');
  update public.user_roles set role='admin' where user_id='${A}';`);
const as = async (uid, role = 'authenticated') => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ''}',false); set role ${role};`); };
const q = async (sql, p) => (await db.query(sql, p)).rows;
const throws = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };
const ins = (key, num, status = 'submitted', extra = '') => q(`insert into public.sensus_submissions (module, payload, source_reference, idempotency_key, status ${extra ? ',' + extra.split('=')[0] : ''}) values ('locomotive', $1::jsonb, 'foto pribadi', $2, $3 ${extra ? ',' + extra.split('=')[1] : ''}) returning *`, [JSON.stringify({ locoNumber: num, class: 'CC 201' }), key, status]);

// ---- pengajuan
await as(U1);
const [s1] = await ins('key-00000001', 'CC 201 01');
ok('U1 mengirim; nama kontributor diambil dari profil; submitted_at terisi', s1.status === 'submitted' && s1.contributor_name === 'Budi' && !!s1.submitted_at && /^SNS-\d{4}$/.test(s1.public_id) && s1.content_hash.length === 32);
let e = await throws(() => ins('key-00000001', 'CC 201 02')); ok('idempotency key sama ditolak', !!e && /sensus_idem_key|duplicate/.test(e));
e = await throws(() => ins('key-00000002', 'CC 201 01')); ok('isi sama (kirim ganda) ditolak walau kunci beda', !!e && /sensus_content_key|duplicate/.test(e));
e = await throws(() => ins('key-00000003', 'CC 201 03', 'accepted')); ok('pengajuan baru tidak boleh langsung accepted', !!e);
e = await throws(() => q(`insert into public.sensus_submissions (module,payload,source_reference,idempotency_key,submitted_by) values ('locomotive','{}'::jsonb,'x1','key-00000009',$1)`, [U2])); ok('tidak dapat mengirim atas nama orang lain', !!e);
const [dr] = await ins('key-00000004', 'CC 201 04', 'draft'); ok('draft dapat disimpan', dr.status === 'draft' && dr.submitted_at === null);
await db.query(`update public.sensus_submissions set payload = '{"locoNumber":"CC 201 04","class":"CC 201","depot":"Jatinegara"}'::jsonb where id=$1`, [dr.id]);
ok('draft dapat diedit dan hash berubah', (await q(`select content_hash from public.sensus_submissions where id=$1`, [dr.id]))[0].content_hash !== dr.content_hash);
ok('draft dapat dikirim (draft→submitted)', (await q(`update public.sensus_submissions set status='submitted' where id=$1 returning status, submitted_at`, [dr.id]))[0].submitted_at !== null);
e = await throws(() => q(`update public.sensus_submissions set status='accepted' where id=$1`, [s1.id])); ok('kontributor tidak dapat menerima pengajuannya sendiri', !!e);
e = await throws(() => q(`update public.sensus_submissions set review_message='lolos' where id=$1`, [s1.id])); ok('kolom review terlindungi dari kontributor', !!e);
e = await throws(() => q(`update public.sensus_submissions set payload='{"locoNumber":"X9"}'::jsonb where id=$1`, [s1.id])); ok('isi terkunci setelah dikirim', !!e);

// ---- visibilitas
await as(U2); ok('U2 tidak melihat pengajuan U1 yang belum diterima', (await q(`select count(*)::int n from public.sensus_submissions`))[0].n === 0);
ok('U2 tidak dapat mengubah pengajuan U1 (0 baris terdampak)', (await db.query(`update public.sensus_submissions set status='withdrawn' where id=$1`, [s1.id])).affectedRows === 0);
await as(null, 'anon'); ok('anon tidak melihat pengajuan belum diterima', (await q(`select id from public.sensus_submissions`)).length === 0);
await as(A); ok('admin melihat semua pengajuan', (await q(`select count(*)::int n from public.sensus_submissions`))[0].n === 2);

// ---- moderasi admin
e = await throws(() => q(`update public.sensus_submissions set status='accepted' where id=$1`, [s1.id])); ok('terima tanpa entitas hasil ditolak (constraint)', !!e);
e = await throws(() => q(`update public.sensus_submissions set status='rejected' where id=$1`, [s1.id])); ok('tolak tanpa pesan ditolak', !!e);
const [loco] = await q(`insert into public.locomotives (loco_number, class, loco_type) values ('CC 201 01','CC 201','diesel_electric') returning id`);
const [acc] = await q(`update public.sensus_submissions set status='accepted', resulting_entity_type='locomotive', resulting_entity_id=$2 where id=$1 returning status, reviewed_by, reviewed_at`, [s1.id, loco.id]);
ok('admin menerima; reviewer & waktu otomatis', acc.status === 'accepted' && acc.reviewed_by === A && !!acc.reviewed_at);
ok('peristiwa & audit log tercatat', (await q(`select count(*)::int n from public.sensus_events where submission_id=$1`, [s1.id]))[0].n === 2 && (await q(`select count(*)::int n from public.audit_logs where action='sensus.accepted'`))[0].n === 1);
e = await throws(() => q(`update public.sensus_submissions set status='submitted' where id=$1`, [s1.id])); ok('status diterima tidak dapat dibuka kembali', !!e);
const [ni] = await ins('key-00000005', 'CC 201 05'); // admin menulis atas nama sendiri
const [ri] = await q(`update public.sensus_submissions set status='needs_info', review_message='Mohon lampirkan foto nomor lokomotif' where id=$1 returning status`, [ni.id]); ok('admin meminta perbaikan dengan pesan', ri.status === 'needs_info');
await as(A); // ni milik admin: pakai U3 untuk alur needs_info pemilik
await as(U3); const [n3] = await ins('key-00000006', 'D 301 01'); await as(A);
await q(`update public.sensus_submissions set status='needs_info', review_message='Tambahkan sumber lokasi' where id=$1`, [n3.id]);
await as(U3);
await q(`update public.sensus_submissions set payload='{"locoNumber":"D 301 01","class":"D 301","depot":"Cirebon"}'::jsonb where id=$1`, [n3.id]);
ok('pemilik dapat memperbaiki saat needs_info lalu mengirim ulang', (await q(`update public.sensus_submissions set status='submitted' where id=$1 returning status`, [n3.id]))[0].status === 'submitted');
ok('pemilik dapat menarik kembali (withdrawn)', (await q(`update public.sensus_submissions set status='withdrawn' where id=$1 returning status`, [n3.id]))[0].status === 'withdrawn');

// ---- anon: kolom publik
await as(null, 'anon');
const pub = await q(`select public_id, contributor_name, status from public.sensus_submissions`);
ok('anon hanya melihat pengajuan diterima + nama kontributor publik', pub.length === 1 && pub[0].contributor_name === 'Budi' && pub[0].status === 'accepted');
e = await throws(() => q(`select submitted_by from public.sensus_submissions`)); ok('anon tidak dapat membaca submitted_by', !!e && /permission denied/i.test(e));
e = await throws(() => q(`select * from public.sensus_submissions`)); ok('anon tidak dapat select * (kolom internal)', !!e);
e = await throws(() => q(`insert into public.sensus_submissions (module,payload,source_reference,idempotency_key) values ('locomotive','{}','xx','key-anon-0001')`)); ok('anon tidak dapat menulis', !!e);

// ---- penilaian komunitas
await as(U1); e = await throws(() => q(`insert into public.sensus_assessments (submission_id, verdict) values ($1,'correct')`, [s1.id])); ok('self-assessment ditolak', !!e && /sendiri/.test(e));
await as(U2); e = await throws(() => q(`insert into public.sensus_assessments (submission_id, verdict) values ($1,'correct')`, [dr.id])); ok('tidak dapat menilai pengajuan belum diterima', !!e);
const [as1] = await q(`insert into public.sensus_assessments (submission_id, verdict) values ($1,'correct') returning id, verdict`, [s1.id]); ok('U2 menilai pengajuan diterima', as1.verdict === 'correct');
e = await throws(() => q(`insert into public.sensus_assessments (submission_id, verdict) values ($1,'correct')`, [s1.id])); ok('satu penilaian aktif per akun per pengajuan', !!e);
await q(`update public.sensus_assessments set verdict='additional', comment='Depo sebenarnya Jatinegara' where id=$1`, [as1.id]);
ok('penilaian dapat diperbarui (tetap 1 baris)', (await q(`select verdict from public.sensus_assessments where submission_id=$1`, [s1.id])).length === 1);
e = await throws(() => q(`insert into public.sensus_assessments (submission_id, verdict) values ($1,'incorrect')`, [s1.id])); ok('(duplikat tetap ditolak)', !!e);
await as(U3); e = await throws(() => q(`insert into public.sensus_assessments (submission_id, verdict) values ($1,'incorrect')`, [s1.id])); ok('“incorrect” wajib komentar', !!e);
ok('U3 menilai dengan komentar', (await q(`insert into public.sensus_assessments (submission_id, verdict, comment) values ($1,'incorrect','Nomor tidak terbaca di foto') returning id`, [s1.id])).length === 1);
ok('U3 tidak dapat mengubah penilaian U2 (0 baris)', (await db.query(`update public.sensus_assessments set verdict='correct' where id=$1`, [as1.id])).affectedRows === 0);
ok('U3 hanya melihat penilaiannya sendiri', (await q(`select user_id from public.sensus_assessments`)).every((r) => r.user_id === U3));
await as(U2); await q(`delete from public.sensus_assessments where id=$1`, [as1.id]);
ok('penilaian dapat ditarik lalu dibuat ulang', (await q(`insert into public.sensus_assessments (submission_id, verdict) values ($1,'correct') returning id`, [s1.id])).length === 1);
await as(A);
ok('riwayat penilaian tercatat di events', (await q(`select count(*)::int n from public.sensus_events where submission_id=$1 and event like 'assessment_%'`, [s1.id]))[0].n >= 4);

// ---- laporan
await as(U2); const [rp] = await q(`insert into public.sensus_reports (submission_id, reason) values ($1,'Foto milik orang lain') returning id, status`, [s1.id]); ok('laporan dibuat (status open)', rp.status === 'open');
e = await throws(() => q(`insert into public.sensus_reports (submission_id, reason) values ($1,'Foto milik orang lain')`, [s1.id])); ok('laporan ganda ditolak', !!e);
ok('pelapor tidak dapat mengubah status laporan (0 baris)', (await db.query(`update public.sensus_reports set status='dismissed' where id=$1`, [rp.id])).affectedRows === 0);
await as(U3); ok('akun lain tidak melihat laporan orang', (await q(`select id from public.sensus_reports`)).length === 0);
await as(A); const [hd] = await q(`update public.sensus_reports set status='actioned' where id=$1 returning handled_by`, [rp.id]); ok('admin menangani laporan (handled_by otomatis)', hd.handled_by === A);

// ---- events, alias, merge, kandidat
await as(U1); ok('kontributor hanya melihat peristiwa miliknya', (await q(`select actor_id from public.sensus_events`)).every((r) => r.actor_id === U1));
e = await throws(() => q(`insert into public.sensus_events (submission_id, event) values ($1,'x')`, [s1.id])); ok('events append-only: tidak dapat ditulis klien', !!e);
e = await throws(() => q(`insert into public.entity_aliases (entity_type, entity_id, alias_number, source_reference) values ('locomotive',$1,'CC 201 99','x1')`, [loco.id])); ok('non-admin tidak dapat menulis alias', !!e);
ok('non-admin tidak melihat baris merges', (await q(`select id from public.entity_merges`)).length === 0);
await as(A);
await q(`insert into public.entity_aliases (entity_type, entity_id, alias_number, source_reference) values ('locomotive',$1,'CC 201 01 (lama)','arsip')`, [loco.id]);
e = await throws(() => q(`insert into public.entity_merges (entity_type, source_entity_id, target_entity_id, source_snapshot, reason) values ('locomotive',$1,$1,'{}','sama saja')`, [loco.id])); ok('merge ke diri sendiri ditolak', !!e);
await as(null, 'anon'); ok('alias terbaca publik', (await q(`select id from public.entity_aliases`)).length === 1);
await as(U1); e = await throws(() => q(`insert into public.sensus_duplicate_candidates (submission_id, entity_type, entity_id, score, method) values ($1,'locomotive',$2,0.9,'trgm')`, [s1.id, loco.id])); ok('kontributor tidak dapat menulis kandidat duplikat', !!e);

// ---- kuota
await as(U4); let n = 0; let lim = null;
for (let i = 0; i < 31; i++) { const r = await throws(() => ins(`quota-key-${String(i).padStart(4, '0')}`, `T ${i} 77`, 'draft')); if (r) { lim = r; break; } n++; }
ok('kuota 30 pengajuan/24 jam', n === 30 && /30 pengajuan/.test(lim ?? ''), `n=${n}`);

// ---- keamanan skema
await as(A); await db.exec('reset role');
const rls = await q(`select relname, relrowsecurity from pg_class where relnamespace='public'::regnamespace and relname = any(array['sensus_submissions','sensus_events','sensus_assessments','sensus_reports','sensus_duplicate_candidates','entity_aliases','entity_merges'])`);
ok('RLS aktif pada 7 tabel baru', rls.length === 7 && rls.every((r) => r.relrowsecurity));
const def = await q(`select p.proname, p.prosecdef, p.proconfig from pg_proc p where pronamespace='private'::regnamespace and proname like 'sensus_%'`);
ok('fungsi penjaga: search_path terkunci, tidak dapat dipanggil klien', def.length === 7 && def.every((f) => (f.proconfig ?? []).some((c) => c.startsWith('search_path='))) && (await q(`select count(*)::int n from pg_proc p where pronamespace='private'::regnamespace and proname like 'sensus_%' and proname <> 'sensus_photo_visible' and has_function_privilege('anon', p.oid, 'execute')`))[0].n === 0);
console.log(res.every(Boolean) ? `\nSEMUA ${res.length} LULUS` : `\n${res.filter((x) => !x).length} GAGAL dari ${res.length}`); process.exit(res.every(Boolean) ? 0 : 1);
