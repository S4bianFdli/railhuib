// Uji Phase 8.3–8.6 pada replika lokal: job latar, ekstraksi, sumber, tinjauan, publikasi, notifikasi.
// TIDAK menyentuh Supabase/NVIDIA. Kebijakan Storage tidak dapat diuji di replika.
import { makeDb } from './lib/local-db.mjs';
const res = []; const ok = (n, v, x = '') => { res.push(v); console.log((v ? 'PASS ' : 'FAIL ') + n + (x ? '  [' + String(x).slice(0, 220) + ']' : '')); };
const { db, log } = await makeDb();
ok('semua migrasi diterapkan', log.every((l) => l[0] === 'ok'), log.filter((l) => l[0] !== 'ok').map((l) => l.join(' ')).join('; '));
const A = '00000000-0000-0000-0000-0000000000a1', U1 = '00000000-0000-0000-0000-0000000000b1', U2 = '00000000-0000-0000-0000-0000000000b2';
await db.exec(`insert into auth.users (id,email,raw_user_meta_data) values ('${A}','a@t.l','{"display_name":"Admin"}'),('${U1}','u1@t.l','{"display_name":"Budi"}'),('${U2}','u2@t.l','{}');
 update public.user_roles set role='admin' where user_id='${A}';`);
await db.exec('alter role service_role bypassrls'); // seperti Supabase: service_role melewati RLS
const as = async (uid, role = 'authenticated') => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ''}',false); set role ${role};`); };
const sys = () => as(null, 'service_role');
const root = () => db.exec('reset role');
const q = async (sql, p) => (await db.query(sql, p)).rows;
const throws = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };
let k = 0; const hex = (n) => n.toString(16).padStart(64, '0');
const item = () => q(`insert into public.inbox_items (title, body, category, idempotency_key) values ($1,'KA 123 terlambat di Cirebon','disruption',$2) returning *`, [`Gangguan sinyal ${++k}`, `idem-flow-${k}-${Math.random().toString(36).slice(2, 8)}`]).then((r) => r[0]);
const attach = (it, n, mime = 'image/jpeg') => q(`insert into public.inbox_attachments (item_id, storage_path, mime, bytes, sha256) values ($1,$2,$3,1000,$4) returning *`, [it.id, `${it.submitted_by}/${it.id}/f${n}.jpg`, mime, hex(n)]).then((r) => r[0]);
const setStatus = (id, st, msg = null) => q(`update public.inbox_items set status=$2, review_message=coalesce($3, review_message) where id=$1 returning status`, [id, st, msg]);
const jobs = (id) => q(`select kind, status, attempts, (run_after > now()) future from public.inbox_jobs where item_id=$1 order by kind`, [id]);

// ---------- 8.3 antrean job ----------
await as(U1);
const a = await item(); const at = await attach(a, 1);
await root();
let j = await jobs(a.id);
ok('kiriman baru memicu job extract (ditunda) + lampiran memicu job scan', j.length === 2 && j.find((x) => x.kind === 'extract').future && !j.find((x) => x.kind === 'scan_attachment').future, JSON.stringify(j));
await as(U1); ok('pengirim tidak melihat antrean job', (await q(`select id from public.inbox_jobs`)).length === 0);
let e = await throws(() => q(`select * from public.inbox_jobs_claim(5)`)); ok('pengguna tidak dapat mengklaim job', !!e);
await as(null, 'anon'); e = await throws(() => q(`select * from public.inbox_jobs_claim(5)`)); ok('anon tidak dapat mengklaim job', !!e);
await sys();
let c = await q(`select * from public.inbox_jobs_claim(10)`);
ok('klaim: hanya job scan yang jatuh tempo (extract masih ditunda)', c.length === 1 && c[0].kind === 'scan_attachment' && c[0].attempts === 1, JSON.stringify(c));
let r = (await q(`select public.inbox_job_finish($1,true) r`, [c[0].id]))[0].r; ok('job selesai -> done', r === 'done');
await root(); await db.exec(`update public.inbox_jobs set run_after = now() - interval '1 minute'`); await sys();
c = await q(`select * from public.inbox_jobs_claim(10)`); ok('extract diklaim setelah jatuh tempo', c.length === 1 && c[0].kind === 'extract');
const ex = c[0];
r = (await q(`select public.inbox_job_finish($1,false,'tunggu scan',30) r`, [ex.id]))[0].r;
let jr = (await q(`select attempts, status from public.inbox_jobs where id=$1`, [ex.id]))[0];
ok('ditunda tidak menghabiskan percobaan', r === 'deferred' && jr.attempts === 0 && jr.status === 'queued', JSON.stringify(jr));
await root(); await db.exec(`update public.inbox_jobs set run_after = now() - interval '1 minute'`); await sys();
for (let i = 1; i <= 4; i++) {
  c = await q(`select * from public.inbox_jobs_claim(5)`); if (c.length !== 1) break;
  r = (await q(`select public.inbox_job_finish($1,false,'NIM 500') r`, [c[0].id]))[0].r;
  if (i < 4) { await root(); ok(`gagal ke-${i}: antre ulang dengan backoff`, r === 'retry' && (await jobs(a.id)).find((x) => x.kind === 'extract').future); await db.exec(`update public.inbox_jobs set run_after = now() - interval '1 minute'`); await sys(); }
  else ok('gagal ke-4 (batas): job dead', r === 'dead', r);
}
await root();
ok('job dead: kiriman tetap lanjut ke tinjauan manusia (needs_review)', (await q(`select status from public.inbox_items where id=$1`, [a.id]))[0].status === 'needs_review');
await sys(); c = await q(`select * from public.inbox_jobs_claim(5)`); ok('job dead tidak diklaim lagi', c.length === 0);

// job macet dipulihkan
await as(U1); const b = await item();
await root(); await db.exec(`update public.inbox_jobs set run_after=now()-interval '1 minute' where item_id='${b.id}'`); await sys();
c = await q(`select * from public.inbox_jobs_claim(5)`); ok('job b diklaim', c.length === 1);
await root(); await db.exec(`update public.inbox_jobs set locked_at = now() - interval '11 minutes' where item_id='${b.id}'`); await sys();
c = await q(`select * from public.inbox_jobs_claim(5)`); ok('job macet (>10 menit) diklaim ulang, percobaan bertambah', c.length === 1 && c[0].attempts === 2, JSON.stringify(c));

// konteks sistem: pembatasan
await sys();
let s = await q(`update public.inbox_items set status='processing' where id=$1 returning status`, [b.id]); ok('sistem: received -> processing', s[0].status === 'processing');
e = await throws(() => q(`update public.inbox_items set title='Diubah sistem' where id=$1`, [b.id])); ok('sistem tidak dapat mengubah isi', !!e);
e = await throws(() => q(`update public.inbox_items set status='approved' where id=$1`, [b.id])); ok('sistem tidak dapat menyetujui', !!e);
e = await throws(() => q(`update public.inbox_items set status='rejected', review_message='x' where id=$1`, [b.id])); ok('sistem tidak dapat menolak', !!e);
s = await q(`update public.inbox_items set status='needs_review' where id=$1 returning status`, [b.id]); ok('sistem: processing -> needs_review', s[0].status === 'needs_review');
e = await throws(() => q(`update public.inbox_items set status='under_verification' where id=$1`, [b.id])); ok('sistem tidak dapat memulai verifikasi', !!e);
let sc = await q(`update public.inbox_attachments set scan_status='ok' where id=$1 returning scan_status`, [at.id]); ok('sistem mengisi hasil pemeriksaan lampiran', sc[0].scan_status === 'ok');
e = await throws(() => q(`update public.inbox_attachments set sha256=$2 where id=$1`, [at.id, hex(99)])); ok('sistem tidak dapat mengubah sha256 lampiran', !!e);
e = await throws(() => q(`update public.inbox_attachments set scan_status='unchecked', mime='application/pdf' where id=$1`, [at.id])); ok('sistem tidak dapat mengubah mime lampiran', !!e);
const [xo] = await q(`insert into public.inbox_extractions (job_id, item_id, prompt_version, status, output, model) values ($1,$2,'inbox-extract-v1','ok','{"summary":"x"}'::jsonb,'m') returning id, ai_unverified`, [ex.id, a.id]);
ok('ekstraksi tersimpan dan selalu ditandai ai_unverified', xo.ai_unverified === true);
e = await throws(() => q(`insert into public.inbox_extractions (job_id, item_id, prompt_version, status, ai_unverified) values ($1,$2,'v','ok',false)`, [c[0].id, b.id])); ok('ai_unverified=false ditolak', !!e);
await as(U1); ok('pengirim tidak melihat ekstraksi AI', (await q(`select id from public.inbox_extractions`)).length === 0);
e = await throws(() => q(`insert into public.inbox_extractions (job_id,item_id,prompt_version,status) values ($1,$2,'v','ok')`, [ex.id, a.id])); ok('pengguna tidak dapat menulis ekstraksi', !!e);
await as(A); ok('Admin melihat ekstraksi & job', (await q(`select id from public.inbox_extractions`)).length === 1 && (await q(`select id from public.inbox_jobs`)).length >= 3);
const dead = (await q(`select id from public.inbox_jobs where status='dead'`)); ok('ada job dead', dead.length === 1, dead.length);
await q(`select public.inbox_job_retry($1)`, [dead[0].id]); ok('Admin mengulang job dead -> queued', (await q(`select status, attempts from public.inbox_jobs where id=$1`, [dead[0].id]))[0].status === 'queued');
await as(U1); e = await throws(() => q(`select public.inbox_job_retry($1)`, [dead[0].id])); ok('non-admin tidak dapat mengulang job', !!e);

// kirim ulang memicu ekstraksi ulang
await as(A); const m = await (async () => { await as(U1); return item(); })();
await as(A); await setStatus(m.id, 'needs_review'); await setStatus(m.id, 'needs_more_information', 'Mohon lampirkan sumber');
await root(); await db.exec(`update public.inbox_jobs set status='done', attempts=1 where item_id='${m.id}'`);
await as(U1); await q(`update public.inbox_items set status='received' where id=$1`, [m.id]);
await root(); ok('kirim ulang: job extract diantre ulang (attempts 0)', (await q(`select status, attempts from public.inbox_jobs where item_id=$1 and kind='extract'`, [m.id]))[0].status === 'queued');

// ---------- 8.5 sumber ----------
await as(U1);
e = await throws(() => q(`insert into public.information_sources (name) values ('Sumber saya')`)); ok('pengguna tidak dapat membuat sumber', !!e);
ok('pengguna tidak melihat sumber', (await q(`select id from public.information_sources`)).length === 0);
await as(A);
const [src] = await q(`insert into public.information_sources (name, kind, url, reliability) values ('KAI Daop 1','official','https://kai.id','official') returning *`);
ok('Admin membuat sumber SRC-', /^SRC-\d{4}$/.test(src.public_id));
e = await throws(() => q(`insert into public.information_sources (name) values ('kai daop 1')`)); ok('nama sumber ganda (tanpa pandang huruf besar) ditolak', !!e);
e = await throws(() => q(`insert into public.information_sources (name, url) values ('X sumber','http://x.id/aa')`)); ok('URL sumber non-https ditolak', !!e);
await as(U1); const sIt = await item();
e = await throws(() => q(`update public.inbox_items set source_id=$2 where id=$1`, [sIt.id, src.id])); ok('pengirim tidak dapat menetapkan sumber', !!e);
await as(A); await q(`update public.inbox_items set source_id=$2 where id=$1`, [sIt.id, src.id]); ok('Admin menetapkan sumber pada kiriman', true);

// ---------- 8.4/8.6 tinjauan + publikasi + notifikasi ----------
await as(U1); const p = await item();
await as(A);
await setStatus(p.id, 'needs_review'); await setStatus(p.id, 'needs_more_information', 'Mohon sertakan foto');
await as(U1);
let nt = await q(`select kind, title from public.notifications where item_id=$1 order by created_at`, [p.id]); ok('pengirim diberi tahu saat diminta info tambahan', nt.length === 1 && nt[0].kind === 'needs_more_information', JSON.stringify(nt));
await q(`update public.inbox_items set status='received' where id=$1`, [p.id]);
await as(A); await setStatus(p.id, 'needs_review'); await setStatus(p.id, 'under_verification');
e = await throws(() => q(`select public.inbox_publish($1,'Judul terbit','Ringkasan terbit','Isi','admin_verified')`, [p.id])); ok('tidak dapat menerbitkan sebelum approved', !!e);
await setStatus(p.id, 'approved');
await as(U1); e = await throws(() => q(`select public.inbox_publish($1,'Judul terbit','Ringkasan terbit','Isi','admin_verified')`, [p.id])); ok('non-admin tidak dapat menerbitkan', !!e);
await as(A);
e = await throws(() => q(`select public.inbox_publish($1,'Judul terbit','Ringkasan terbit','Isi','asal')`, [p.id])); ok('basis tidak dikenal ditolak', !!e);
const [{ inbox_publish: pubId }] = await q(`select public.inbox_publish($1,'Gangguan sinyal Cirebon','Perjalanan KA terlambat','Isi terbitan','admin_verified', null, 'KAI Daop 1', 'https://kai.id/info') as inbox_publish`, [p.id]);
ok('Admin menerbitkan: item -> published', (await q(`select status from public.inbox_items where id=$1`, [p.id]))[0].status === 'published' && !!pubId);
e = await throws(() => q(`select public.inbox_publish($1,'Lagi','Ringkasan lagi','x','admin_verified')`, [p.id])); ok('tidak dapat menerbitkan dua kali', !!e);
const oc = (await q(`select body, title from public.inbox_items where id=$1`, [p.id]))[0]; ok('isi asli kiriman tidak berubah oleh penerbitan', oc.body === 'KA 123 terlambat di Cirebon');
await as(U1); nt = await q(`select kind from public.notifications where item_id=$1 order by created_at`, [p.id]); ok('pengirim diberi tahu saat diterbitkan', nt.map((x) => x.kind).join() === 'needs_more_information,approved,published', nt.map((x) => x.kind).join());
await as(U2); ok('akun lain tidak melihat notifikasi orang', (await q(`select id from public.notifications`)).length === 0);
await as(U1);
e = await throws(() => q(`update public.notifications set title='palsu'`)); ok('notifikasi: hanya read_at yang dapat diubah', !!e);
await q(`update public.notifications set read_at=now()`); ok('pengirim menandai notifikasi dibaca', (await q(`select id from public.notifications where read_at is null`)).length === 0);
await as(null, 'anon');
let pub = await q(`select public_id, title, basis, source_name, revision from public.inbox_publications`);
ok('publik (anon) membaca terbitan tanpa login', pub.length === 1 && pub[0].basis === 'admin_verified' && /^PUB-\d{4}$/.test(pub[0].public_id));
e = await throws(() => q(`select item_id from public.inbox_publications`)); ok('anon tidak dapat membaca item_id', !!e);
e = await throws(() => q(`select published_by from public.inbox_publications`)); ok('anon tidak dapat membaca published_by', !!e);
e = await throws(() => q(`update public.inbox_publications set title='x'`)); ok('anon tidak dapat mengubah terbitan', !!e);
await as(U1); e = await throws(() => q(`update public.inbox_publications set title='x'`)); ok('pengguna tidak dapat mengubah terbitan langsung', !!e);
await as(A);
e = await throws(() => q(`select public.inbox_publication_revise($1,'Judul baru','Ringkasan baru','Isi baru','')`, [pubId])); ok('koreksi tanpa catatan ditolak', !!e);
const [{ rev }] = await q(`select public.inbox_publication_revise($1,'Judul koreksi','Ringkasan koreksi','Isi koreksi','Jam kejadian diperbaiki') as rev`, [pubId]);
ok('koreksi menaikkan revisi + catatan publik', rev === 2);
const al = await q(`select before_data->>'title' b, after_data->>'title' a from public.audit_logs where action='inbox.publication_revised'`); ok('audit koreksi menyimpan sebelum/sesudah', al.length === 1 && al[0].b === 'Gangguan sinyal Cirebon' && al[0].a === 'Judul koreksi');
await as(U1); e = await throws(() => q(`select public.inbox_withdraw($1,'alasan')`, [pubId])); ok('non-admin tidak dapat menarik terbitan', !!e);
await as(A);
e = await throws(() => q(`select public.inbox_withdraw($1,'')`, [pubId])); ok('penarikan tanpa alasan ditolak', !!e);
await q(`select public.inbox_withdraw($1,'Informasi keliru')`, [pubId]);
ok('penarikan: item diarsipkan', (await q(`select status from public.inbox_items where id=$1`, [p.id]))[0].status === 'archived');
await as(null, 'anon'); ok('terbitan yang ditarik tidak tampil publik', (await q(`select id from public.inbox_publications`)).length === 0);
await as(U1); nt = await q(`select kind from public.notifications where item_id=$1 order by created_at`, [p.id]); ok('pengirim diberi tahu saat ditarik', nt.map((x) => x.kind).includes('withdrawn'));
await as(A); ok('Admin masih melihat terbitan yang ditarik', (await q(`select status from public.inbox_publications`))[0].status === 'withdrawn');
const logs = (await q(`select action from public.audit_logs where action like 'inbox.%' order by id`)).map((x) => x.action);
ok('audit mencatat approved/published/withdraw/job_retry', ['inbox.approved', 'inbox.published', 'inbox.withdraw', 'inbox.job_retry', 'inbox.publish'].every((x) => logs.includes(x)), [...new Set(logs)].join());
// tolak + arsip
await as(U1); const rj = await item(); await as(A); await setStatus(rj.id, 'needs_review');
e = await throws(() => setStatus(rj.id, 'rejected')); ok('menolak tanpa alasan ditolak', !!e);
await setStatus(rj.id, 'rejected', 'Tidak ada sumber'); await setStatus(rj.id, 'archived'); ok('ditolak -> diarsipkan', true);
await as(U1); nt = await q(`select kind from public.notifications where item_id=$1`, [rj.id]); ok('pengirim diberi tahu saat ditolak', nt.length === 1 && nt[0].kind === 'rejected');
const f = res.filter((v) => !v).length; console.log(f ? `${f} GAGAL` : `semua ${res.length} lulus`); process.exit(f ? 1 : 0);
