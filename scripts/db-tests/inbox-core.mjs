// Uji skema inti Inbox (8.1) pada replika lokal. Kebijakan Storage TIDAK dapat diuji di replika.
import { makeDb } from './lib/local-db.mjs';
const res = []; const ok = (n, v, x = '') => { res.push(v); console.log((v ? 'PASS ' : 'FAIL ') + n + (x ? '  [' + String(x).slice(0, 220) + ']' : '')); };
const { db, log } = await makeDb();
ok('semua migrasi diterapkan', log.every((l) => l[0] === 'ok'), log.filter((l) => l[0] !== 'ok').map((l) => l.join(' ')).join('; '));
const A = '00000000-0000-0000-0000-0000000000a1', U1 = '00000000-0000-0000-0000-0000000000b1', U2 = '00000000-0000-0000-0000-0000000000b2', C = '00000000-0000-0000-0000-0000000000c1';
await db.exec(`insert into auth.users (id,email,raw_user_meta_data) values ('${A}','a@t.l','{"display_name":"Admin"}'),('${U1}','u1@t.l','{"display_name":"Budi"}'),('${U2}','u2@t.l','{}'),('${C}','c@t.l','{}');
 update public.user_roles set role='admin' where user_id='${A}'; update public.user_roles set role='contributor' where user_id='${C}';`);
const as = async (uid, role = 'authenticated') => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ''}',false); set role ${role};`); };
const q = async (sql, p) => (await db.query(sql, p)).rows;
const throws = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };
let k = 0; const hex = (n) => n.toString(16).padStart(64, '0');
const item = (extra = {}) => q(`insert into public.inbox_items (title, body, category, external_url, idempotency_key) values ($1,$2,$3,$4,$5) returning *`,
  [extra.title ?? `Gangguan sinyal ${++k}`, extra.body === undefined ? 'KA 123 terlambat di Cirebon' : extra.body, extra.category ?? 'disruption', extra.url ?? null, extra.key ?? `idem-key-${k}-${Math.random().toString(36).slice(2, 8)}`]).then((r) => r[0]);
const setStatus = (id, st, msg = null) => q(`update public.inbox_items set status=$2, review_message=coalesce($3, review_message) where id=$1 returning status`, [id, st, msg]);

await as(U1);
let a = await item();
ok('kiriman dibuat: INB-, received, nama kontributor dari profil, hash terisi', /^INB-\d{4}$/.test(a.public_id) && a.status === 'received' && a.contributor_name === 'Budi' && a.content_hash.length === 32, a.public_id);
let e = await throws(() => item({ title: a.title, body: a.body })); ok('isi sama persis (hash) ditolak', !!e);
e = await throws(() => item({ key: a.idempotency_key, title: 'lain sama sekali' })); ok('Idempotency-Key ganda ditolak', !!e);
e = await throws(() => item({ body: null })); ok('tanpa isi & tanpa tautan ditolak', !!e);
ok('tautan https tanpa isi diterima', !!(await item({ body: null, url: 'https://kai.id/info/123' })));
e = await throws(() => item({ body: null, url: 'http://kai.id/x' })); ok('tautan http/non-https ditolak', !!e);
e = await throws(() => item({ body: null, url: 'javascript:alert(1)' })); ok('skema javascript: ditolak', !!e);
e = await throws(() => q(`insert into public.inbox_items (title, body, idempotency_key, status) values ('Judul x','isi','idem-st-0001','approved')`)); ok('tidak dapat membuat langsung berstatus approved', !!e);
e = await throws(() => q(`insert into public.inbox_items (title, body, idempotency_key, submitted_by) values ('Judul y','isi y','idem-st-0002',$1)`, [U2])); ok('tidak dapat mengirim atas nama orang lain', !!e);
const [ch] = await q(`insert into public.inbox_items (title, body, idempotency_key, channel) values ('Judul z','isi z','idem-st-0003','admin') returning channel`); ok('pengguna biasa tidak dapat memakai kanal admin', ch.channel === 'web');
await as(U2); ok('akun lain tidak melihat kiriman orang', (await q(`select id from public.inbox_items`)).length === 0);
await as(null, 'anon'); e = await throws(() => q(`select id from public.inbox_items`)); ok('anon tidak punya akses', !!e);
await as(U1);
await q(`update public.inbox_items set title='Gangguan sinyal (diperbarui)' where id=$1`, [a.id]); ok('pengirim dapat menyunting saat received', true);
e = await throws(() => setStatus(a.id, 'approved')); ok('pengirim tidak dapat menyetujui sendiri', !!e);
e = await throws(() => setStatus(a.id, 'needs_review')); ok('pengirim tidak dapat memindah status', !!e);
// Admin: mesin status
await as(A);
e = await throws(() => setStatus(a.id, 'published')); ok('received -> published ditolak mesin status', !!e);
e = await throws(() => setStatus(a.id, 'approved')); ok('received -> approved ditolak (wajib lewat verifikasi)', !!e);
await setStatus(a.id, 'needs_review'); await setStatus(a.id, 'under_verification');
e = await throws(() => setStatus(a.id, 'rejected')); ok('reject tanpa pesan ditolak', !!e);
const [ap] = await setStatus(a.id, 'approved'); ok('under_verification -> approved oleh Admin', ap.status === 'approved');
const [cur] = await q(`select reviewed_by, reviewed_at from public.inbox_items where id=$1`, [a.id]); ok('reviewer & waktu terisi otomatis', cur.reviewed_by === A && !!cur.reviewed_at);
e = await throws(() => q(`update public.inbox_items set body='diubah peninjau' where id=$1`, [a.id])); ok('Admin tidak dapat mengubah isi asli', !!e && /asli/.test(e));
await as(U1); e = await throws(() => q(`update public.inbox_items set title='sunting setelah disetujui' where id=$1`, [a.id])); ok('pengirim tidak dapat menyunting setelah diproses', !!e);
ok('pengirim tak dapat menulis kolom review', (await throws(() => q(`update public.inbox_items set review_message='palsu' where id=$1`, [a.id]))) !== null);
// needs_more_information alur
await as(U1); const b = await item({ title: 'Info stasiun baru', body: 'ada loket baru' });
await as(A); await setStatus(b.id, 'needs_review'); await setStatus(b.id, 'needs_more_information', 'Mohon sertakan sumber.');
await as(U1); await q(`update public.inbox_items set body='ada loket baru di Gambir, sumber: pengumuman stasiun' where id=$1`, [b.id]);
const [rs] = await setStatus(b.id, 'received'); ok('pengirim melengkapi lalu mengirim ulang (needs_more_information -> received)', rs.status === 'received');
// events
await as(A);
const ev = await q(`select kind, to_status, visibility from public.inbox_events where item_id=$1 order by id`, [a.id]);
ok('riwayat tercatat otomatis (created + 3 perubahan status)', ev[0].kind === 'created' && ev.filter((x) => x.kind === 'status_changed').length === 3, JSON.stringify(ev.map((x) => x.to_status)));
await q(`insert into public.inbox_events (item_id, actor_id, kind, visibility, message) values ($1,$2,'note','internal','catatan internal')`, [a.id, A]); ok('Admin menulis catatan internal', true);
await as(U1);
ok('pengirim melihat riwayat tapi bukan catatan internal', (await q(`select id from public.inbox_events where item_id=$1 and visibility='internal'`, [a.id])).length === 0 && (await q(`select id from public.inbox_events where item_id=$1`, [a.id])).length >= 5);
e = await throws(() => q(`insert into public.inbox_events (item_id, actor_id, kind, message) values ($1,$2,'note','palsu')`, [a.id, U1])); ok('pengguna tidak dapat menulis riwayat', !!e);
e = await throws(() => q(`update public.inbox_events set message='x'`)); ok('riwayat tidak dapat diubah (tanpa hak UPDATE)', !!e);
await as(A); ok('audit log tercatat untuk perubahan status', (await q(`select count(*)::int n from public.audit_logs where entity_type='inbox_item' and entity_id=$1`, [a.public_id]))[0].n === 3);
// lampiran
await as(U1);
const att = (item, n, extra = {}) => q(`insert into public.inbox_attachments (item_id, storage_path, mime, bytes, sha256, original_name) values ($1,$2,$3,$4,$5,'bukti.jpg') returning *`, [item, extra.path ?? `${U1}/${item}/f${n}.jpg`, extra.mime ?? 'image/jpeg', extra.bytes ?? 120000, hex(n)]);
const c1 = await item({ title: 'Dengan lampiran', body: 'lihat foto' });
const [at] = await att(c1.id, 1); ok('lampiran dilampirkan; scan_status unchecked', at.scan_status === 'unchecked');
e = await throws(() => att(c1.id, 1)); ok('lampiran sama (hash) ditolak', !!e);
e = await throws(() => att(c1.id, 2, { mime: 'image/svg+xml' })); ok('SVG ditolak', !!e);
e = await throws(() => att(c1.id, 3, { mime: 'text/html' })); ok('HTML ditolak', !!e);
e = await throws(() => att(c1.id, 4, { bytes: 20_000_000 })); ok('> 10 MB ditolak', !!e);
e = await throws(() => att(c1.id, 5, { path: `${U2}/${c1.id}/x.jpg` })); ok('path milik orang lain ditolak', !!e);
ok('PDF diterima', !!(await att(c1.id, 6, { mime: 'application/pdf', path: `${U1}/${c1.id}/d.pdf` })));
for (let i = 7; i <= 9; i++) await att(c1.id, i);
e = await throws(() => att(c1.id, 10)); ok('maksimal 5 lampiran per kiriman', !!e && /5 lampiran/.test(e));
await as(U2); e = await throws(() => q(`insert into public.inbox_attachments (item_id, storage_path, mime, bytes, sha256) values ($1,$2,'image/jpeg',100,$3)`, [c1.id, `${U2}/${c1.id}/z.jpg`, hex(77)])); ok('akun lain tidak dapat melampirkan ke kiriman orang', !!e);
ok('akun lain tidak melihat lampiran', (await q(`select id from public.inbox_attachments`)).length === 0);
await as(A); await q(`update public.inbox_attachments set scan_status='ok' where id=$1`, [at.id]); ok('Admin menandai hasil pemeriksaan lampiran', true);
e = await throws(() => q(`update public.inbox_attachments set sha256=$2 where id=$1`, [at.id, hex(99)])); ok('Admin tidak dapat mengubah hash/path lampiran', !!e);
await as(U1); await setStatus(c1.id, 'received').catch(() => 0);
await as(A); await setStatus(c1.id, 'needs_review');
await as(U1); e = await throws(() => att(c1.id, 20)); ok('lampiran tidak dapat ditambah setelah diproses', !!e);
ok('pengirim tidak dapat menghapus lampiran setelah diproses', (await db.query(`delete from public.inbox_attachments where id=$1`, [at.id])).affectedRows === 0);
// kuota
await as(U2); let n = 0, lim = null; for (let i = 0; i < 21; i++) { const r = await throws(() => item({ title: `Kuota ${i}`, body: `isi unik ${i}`, key: `quota-key-${i}-xx` })); if (r) { lim = r; break; } n++; }
ok('kuota user 20/24 jam', n === 20 && /20 kiriman/.test(lim ?? ''), `n=${n}`);
await as(C); n = 0; lim = null; for (let i = 0; i < 61; i++) { const r = await throws(() => item({ title: `Kontributor ${i}`, body: `isi unik ${i}`, key: `cquota-key-${i}-xx` })); if (r) { lim = r; break; } n++; }
ok('kuota contributor 60/24 jam', n === 60 && /60 kiriman/.test(lim ?? ''), `n=${n}`);
// hardening
await as(A); await db.exec('reset role');
const rls = await q(`select relname, relrowsecurity from pg_class where relnamespace='public'::regnamespace and relname in ('inbox_items','inbox_attachments','inbox_events')`);
ok('RLS aktif pada 3 tabel', rls.length === 3 && rls.every((r) => r.relrowsecurity));
ok('fungsi inbox_* di private tidak dapat dipanggil klien & search_path terkunci', (await q(`select count(*)::int n from pg_proc p where pronamespace='private'::regnamespace and proname like 'inbox_%' and proname <> 'inbox_transition_ok' and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'))`))[0].n === 0
  && (await q(`select count(*)::int n from pg_proc p where pronamespace='private'::regnamespace and proname like 'inbox_%' and not exists (select 1 from unnest(coalesce(proconfig,'{}')) c where c like 'search_path=%')`))[0].n === 0);
ok('tidak ada hak anon pada tabel inbox', (await q(`select count(*)::int n from information_schema.role_table_grants where grantee='anon' and table_name like 'inbox_%'`))[0].n === 0);
const f = res.filter((v) => !v).length; console.log(f ? `${f} GAGAL` : `semua ${res.length} lulus`); process.exit(f ? 1 : 0);
