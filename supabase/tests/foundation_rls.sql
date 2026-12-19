-- Uji keamanan foundation (RLS, grant kolom, trigger guard, audit).
-- Jalankan di SQL Editor / execute_sql pada project NON-produksi atau saat tabel masih kosong.
-- Skrip membuat user uji di dalam satu transaksi lalu SENGAJA menggagalkannya di akhir
-- (RAISE EXCEPTION) sehingga seluruh data uji di-rollback. Hasil muncul di pesan error.
-- Semua baris harus berakhiran PASS.

do $$
declare
  a uuid := '00000000-0000-0000-0000-0000000000a1';
  b uuid := '00000000-0000-0000-0000-0000000000b2';
  c uuid := '00000000-0000-0000-0000-0000000000c3';
  res text := '';
  n int; cnt int; r text; msg text; ok boolean;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (a, 'a@test.local', '{}'),
    (b, 'b@test.local', '{"role":"admin","display_name":"Bee"}'),
    (c, 'c@test.local', '{}');

  -- T1: akun baru otomatis User + profil dibuat
  select role::text into r from public.user_roles where user_id = a;
  select count(*) into cnt from public.profiles where id = a;
  res := res || format('T1 akun baru -> role=%s profil=%s : %s', r, cnt, case when r='user' and cnt=1 then 'PASS' else 'FAIL' end) || E'\n';

  -- T2: metadata role=admin diabaikan
  select role::text into r from public.user_roles where user_id = b;
  select display_name into msg from public.profiles where id = b;
  res := res || format('T2 metadata role=admin diabaikan -> role=%s display_name=%s : %s', r, msg, case when r='user' and msg='Bee' then 'PASS' else 'FAIL' end) || E'\n';

  -- T3-T7, T12: user biasa
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  update public.user_roles set role = 'admin' where user_id = a;
  get diagnostics n = row_count;
  select count(*) into cnt from public.user_roles;
  declare cnt_audit int; cnt_prof int; own_n int; begin
    select count(*) into cnt_audit from public.audit_logs;
    update public.profiles set display_name = 'hacked' where id = b;
    get diagnostics cnt_prof = row_count;
    update public.profiles set display_name = 'Aaa' where id = a;
    get diagnostics own_n = row_count;
    res := res || format('T5 user baca audit_logs -> %s baris : %s', cnt_audit, case when cnt_audit=0 then 'PASS' else 'FAIL' end) || E'\n';
    res := res || format('T6a user edit profil orang lain -> %s baris : %s', cnt_prof, case when cnt_prof=0 then 'PASS' else 'FAIL' end) || E'\n';
    res := res || format('T6b user edit profil sendiri -> %s baris : %s', own_n, case when own_n=1 then 'PASS' else 'FAIL' end) || E'\n';
  end;
  begin
    update public.user_roles set updated_by = a where user_id = a;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  res := res || format('T7 user ubah kolom updated_by -> ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin
    insert into public.audit_logs (action, entity_type) values ('fake','fake');
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  res := res || format('T12 user insert audit_logs -> ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  reset role;
  select role::text into r from public.user_roles where user_id = a;
  res := res || format('T3 user naikkan role sendiri -> %s baris, role tetap=%s : %s', n, r, case when n=0 and r='user' then 'PASS' else 'FAIL' end) || E'\n';
  res := res || format('T4 user lihat user_roles -> %s baris (harus 1) : %s', cnt, case when cnt=1 then 'PASS' else 'FAIL' end) || E'\n';

  -- T8: anon
  set local role anon;
  select count(*) into cnt from public.profiles;
  begin
    perform 1 from public.user_roles;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  reset role;
  res := res || format('T8 anon baca profiles=%s baris, user_roles ditolak=%s : %s', cnt, ok, case when cnt>=3 and ok then 'PASS' else 'FAIL' end) || E'\n';

  -- T15: validasi username
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  begin
    update public.profiles set username = 'A!' where id = c;
    ok := false;
  exception when check_violation then ok := true; end;
  update public.profiles set username = 'rail_fan' where id = c;
  get diagnostics n = row_count;
  reset role;
  res := res || format('T15 username invalid ditolak=%s, valid diterima=%s baris : %s', ok, n, case when ok and n=1 then 'PASS' else 'FAIL' end) || E'\n';

  -- T13: user_id immutable
  begin
    update public.user_roles set user_id = gen_random_uuid() where user_id = c;
    ok := false;
  exception when others then ok := (sqlerrm like '%tidak dapat diubah%' or sqlstate in ('23503','42501')); end;
  res := res || format('T13 ubah user_id -> ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';

  -- T9, T11: admin (dipromosikan lewat SQL editor/postgres, satu-satunya cara bootstrap)
  update public.user_roles set role = 'admin' where user_id = b;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  update public.user_roles set role = 'contributor' where user_id = a;
  get diagnostics n = row_count;
  select count(*) into cnt from public.user_roles;
  declare audit_n int; begin
    select count(*) into audit_n from public.audit_logs;
    reset role;
    res := res || format('T9 admin ubah role user lain -> %s baris, admin lihat semua user_roles=%s : %s', n, cnt, case when n=1 and cnt=3 then 'PASS' else 'FAIL' end) || E'\n';
    res := res || format('T11 admin baca audit_logs -> %s baris : %s', audit_n, case when audit_n>=2 then 'PASS' else 'FAIL' end) || E'\n';
  end;
  select count(*) into cnt from public.audit_logs
    where entity_id = a::text and actor_id = b and after_data->>'role' = 'contributor' and before_data->>'role' = 'user';
  res := res || format('T9b audit log tercatat (actor=admin, before=user, after=contributor) -> %s : %s', cnt, case when cnt=1 then 'PASS' else 'FAIL' end) || E'\n';

  -- T10: admin terakhir tidak boleh menurunkan diri
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  begin
    update public.user_roles set role = 'user' where user_id = b;
    ok := false;
  exception when others then ok := sqlerrm like '%admin terakhir%'; end;
  reset role;
  res := res || format('T10 admin terakhir turunkan diri -> ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';

  -- T14: dengan dua admin, penurunan diri diperbolehkan
  update public.user_roles set role = 'admin' where user_id = c;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  update public.user_roles set role = 'user' where user_id = b;
  get diagnostics n = row_count;
  reset role;
  res := res || format('T14 dua admin, satu turun -> %s baris : %s', n, case when n=1 then 'PASS' else 'FAIL' end) || E'\n';

  raise exception E'HASIL UJI (transaksi sengaja di-rollback):\n%', res;
end $$;
