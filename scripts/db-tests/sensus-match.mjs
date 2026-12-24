// Uji sensus_match (7.3) pada replika lokal. TIDAK menyentuh Supabase.
import { makeDb } from './lib/local-db.mjs';
const res = []; const ok = (n, v, x = '') => { res.push(v); console.log((v ? 'PASS ' : 'FAIL ') + n + (x ? '  [' + x + ']' : '')); };
const { db, log } = await makeDb();
ok('semua migrasi diterapkan', log.every((l) => l[0] === 'ok'), log.filter((l) => l[0] !== 'ok').map((l) => l.join(' ')).join('; '));
const U = '00000000-0000-0000-0000-0000000000b1';
await db.exec(`insert into auth.users (id,email) values ('${U}','u@t.l');
 insert into public.locomotives (loco_number,class,loco_type) values ('CC 201 77','CC 201','diesel_electric'),('CC 206 13','CC 206','diesel_electric');
 insert into public.rolling_stock_units (category,unit_number) values ('passenger','K1 0 12 05'),('dining','M1 0 12 05');
 insert into public.liveries (name) values ('Argo Parahyangan'),('Argo Baru');
 insert into public.train_formations (name,source_reference) values ('Argo Bromo Anggrek','catatan');`);
const as = async (uid, role = 'authenticated') => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ''}',false); set role ${role};`); };
const m = async (mod, key) => (await db.query(`select * from public.sensus_match($1::public.sensus_module,$2)`, [mod, key])).rows;
await as(U);
let r = await m('locomotive', 'cc201-77'); ok('nomor sama persis (beda format) → skor 1, exact_number', r.length >= 1 && r[0].public_id.startsWith('LOC-') && Number(r[0].score) === 1 && r[0].method === 'exact_number', JSON.stringify(r[0]));
r = await m('locomotive', 'CC 201 78'); ok('nomor mirip → trgm < 1, tidak otomatis cocok', r.some((x) => x.method === 'trgm' && Number(x.score) < 1));
r = await m('locomotive', 'ZZ 999 99'); ok('tidak ada kandidat bila tak mirip', r.length === 0);
r = await m('passenger', 'K1 0 12 05'); ok('sarana dibatasi kategori modul (dining tidak muncul untuk passenger)', r.length === 1 && r[0].entity_type === 'rolling_stock');
r = await m('dining', 'M1 0 12 05'); ok('kategori dining cocok', r.length === 1);
r = await m('livery', 'argo parahyangan'); ok('livery nama sama persis (abaikan huruf besar)', r[0].method === 'exact_number' && Number(r[0].score) === 1);
r = await m('formation', 'Argo Bromo Anggrek'); ok('formasi cocok', r.length === 1);
r = await m('trainset', 'KFW 01'); ok('trainset belum punya tabel → tidak ada kandidat entitas', r.length === 0);
r = await m('locomotive', ' '); ok('kunci kosong → kosong', r.length === 0);
// alias nomor lama
await db.exec(`reset role;`);
const [l] = (await db.query(`select id from public.locomotives where loco_number='CC 206 13'`)).rows;
await db.query(`insert into public.entity_aliases (entity_type,entity_id,alias_number,source_reference) values ('locomotive',$1,'CC 206 99','catatan renumber')`, [l.id]);
await as(U); r = await m('locomotive', 'CC 206 99'); ok('alias nomor lama menemukan entitas (skor 0.95)', r.some((x) => x.public_id.startsWith('LOC-') && Number(x.score) === 0.95));
// entitas terarsip tidak ditawarkan
await db.exec(`reset role; update public.locomotives set archived_at=now() where loco_number='CC 201 77';`); await as(U);
r = await m('locomotive', 'CC 201 77'); ok('entitas terarsip tidak menjadi kandidat', !r.some((x) => x.label === 'CC 201 77'));
await as(null, 'anon'); let e = null; try { await m('locomotive', 'CC 201 77'); } catch (x) { e = x.message; } ok('anon tidak boleh menjalankan fungsi', !!e);
const f = res.filter((v) => !v).length; console.log(f ? `${f} GAGAL` : `semua ${res.length} lulus`); process.exit(f ? 1 : 0);
