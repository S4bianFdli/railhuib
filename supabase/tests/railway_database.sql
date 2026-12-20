-- Uji database sarana. Semua di-rollback (RAISE EXCEPTION); setiap baris harus PASS.
do $$
declare
  ub uuid := '00000000-0000-0000-0000-0000000000b2';
  uu uuid := '00000000-0000-0000-0000-0000000000a1';
  res text := ''; liv uuid; loc uuid; rs1 uuid; rs2 uuid; frm uuid; ok boolean; n int; pid text; norm text; cnt int;
begin
  insert into auth.users (id, email) values (ub, 'b@test.local'), (uu, 'a@test.local');
  update public.user_roles set role = 'admin' where user_id = ub;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  insert into public.liveries (name, period_start, period_end) values ('Argo Merah', 2010, 2015) returning id into liv;
  insert into public.locomotives (loco_number, class, loco_type, livery_id) values ('CC 201 77', 'CC201', 'diesel_electric', liv) returning id into loc;
  select public_id, number_normalized into pid, norm from public.locomotives where id = loc;
  res := res || format('T1 id publik=%s normalisasi=%s : %s', pid, norm, case when pid = 'LOC-0001' and norm = 'CC20177' then 'PASS' else 'FAIL' end) || E'\n';

  begin insert into public.locomotives (loco_number) values ('cc-201-77'); ok := false;
  exception when unique_violation then ok := true; end;
  res := res || format('T2 nomor lokomotif ganda (varian penulisan) ditolak : %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';

  begin insert into public.locomotives (loco_number, operational_status) values ('CC 203 01', 'active'); ok := false;
  exception when check_violation then ok := true; end;
  res := res || format('T3 status operasional tanpa sumber ditolak : %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';

  insert into public.locomotives (loco_number, operational_status, source_reference) values ('CC 203 01', 'active', 'https://contoh.test/sumber');
  insert into public.rolling_stock_units (category, unit_number) values ('passenger', 'K1 0 12 34') returning id into rs1;
  insert into public.rolling_stock_units (category, unit_number) values ('dining', 'M1 0 01') returning id into rs2;
  begin insert into public.rolling_stock_units (category, unit_number) values ('passenger', 'k1-0-12-34'); ok := false;
  exception when unique_violation then ok := true; end;
  res := res || format('T4 nomor sarana ganda dalam kategori sama ditolak : %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';

  begin insert into public.train_formations (name) values ('Tanpa Sumber'); ok := false;
  exception when not_null_violation then ok := true; end;
  res := res || format('T5 formasi tanpa sumber ditolak : %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';

  insert into public.train_formations (name, locomotive_id, source_reference) values ('Formasi Uji', loc, 'catatan uji') returning id into frm;
  n := public.set_formation_units(frm, json_build_array(json_build_object('position',1,'rolling_stock_id',rs1), json_build_object('position',2,'rolling_stock_id',rs2))::jsonb);
  begin perform public.set_formation_units(frm, json_build_array(json_build_object('position',1,'rolling_stock_id',rs1), json_build_object('position',2,'rolling_stock_id',rs1))::jsonb); ok := false;
  exception when unique_violation then ok := true; end;
  select count(*) into cnt from public.train_formation_units where formation_id = frm;
  res := res || format('T6 formasi: set=%s, sarana ganda ditolak=%s, isi tetap=%s : %s', n, ok, cnt, case when n = 2 and ok and cnt = 2 then 'PASS' else 'FAIL' end) || E'\n';
  reset role;

  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', json_build_object('sub', uu, 'role', 'authenticated')::text, true);
    insert into public.locomotives (loco_number) values ('XX 1 1'); ok := false;
  exception when insufficient_privilege then ok := true; end;
  reset role;
  res := res || format('T7 non-admin tidak bisa menulis : %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';

  set local role anon;
  select count(*) into cnt from public.locomotives;
  reset role;
  res := res || format('T8 anon dapat membaca (%s lokomotif) : %s', cnt, case when cnt = 2 then 'PASS' else 'FAIL' end) || E'\n';

  select count(*) into cnt from public.geographic_change_history where entity_type in ('locomotives','liveries','rolling_stock_units','train_formations');
  res := res || format('T9 riwayat perubahan tercatat (%s) : %s', cnt, case when cnt >= 6 then 'PASS' else 'FAIL' end) || E'\n';

  perform setval('private.locomotive_seq', 1, false); perform setval('private.livery_seq', 1, false);
  perform setval('private.rolling_stock_seq', 1, false); perform setval('private.formation_seq', 1, false);
  raise exception E'HASIL UJI\n%', res;
end $$;
