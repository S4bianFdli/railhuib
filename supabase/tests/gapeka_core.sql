-- Uji inti GAPEKA. Semua di-rollback; setiap baris harus PASS.
do $$
declare
  ub uuid := '00000000-0000-0000-0000-0000000000b2';
  uu uuid := '00000000-0000-0000-0000-0000000000a1';
  res text := ''; s1 uuid; s2 uuid; s3 uuid; v1 uuid; v2 uuid; v3 uuid; v4 uuid; j jsonb; n int; ok boolean; st text; cnt int; t1 uuid;
  trips1 jsonb;
begin
  insert into auth.users (id, email) values (ub, 'b@test.local'), (uu, 'a@test.local');
  update public.user_roles set role = 'admin' where user_id = ub;
  insert into public.railway_stations (name, geom) values ('Uji A', extensions.st_setsrid(extensions.st_makepoint(107.6,-6.9),4326)) returning id into s1;
  insert into public.railway_stations (name, geom) values ('Uji B', extensions.st_setsrid(extensions.st_makepoint(107.9,-7.0),4326)) returning id into s2;
  insert into public.railway_stations (name) values ('Uji C tanpa koordinat') returning id into s3;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);

  -- T1: versi penuh + manifest + 2 perjalanan valid
  j := public.create_gapeka_version('{"name":"Uji 1","update_mode":"full","effective_from":"2026-01-01"}'::jsonb,
         '[{"type":"region","value":"Daop 1"}]'::jsonb);
  v1 := (j ->> 'id')::uuid;
  trips1 := jsonb_build_array(
    jsonb_build_object('train_number','101','train_name','Uji Express','region','Daop 1','category','KA Uji','operating_days',127,
      'stops', jsonb_build_array(jsonb_build_object('station_id',s1,'departure_s',21600), jsonb_build_object('station_id',s2,'arrival_s',25200,'departure_s',25260), jsonb_build_object('station_id',s3,'arrival_s',28800))),
    jsonb_build_object('train_number','102','region','Daop 1','category','KA Uji','operating_days',31,
      'stops', jsonb_build_array(jsonb_build_object('station_id',s2,'departure_s',30000), jsonb_build_object('station_id',s1,'arrival_s',34000))));
  n := public.import_gapeka_trips(v1, trips1);
  j := public.validate_gapeka_version(v1);
  res := res || format('T1 validasi %s (impor=%s) : %s', j, n, case when n = 2 and j->>'status' = 'validated' and (j->>'warnings')::int = 1 then 'PASS' else 'FAIL' end) || E'\n';

  -- T2: perjalanan waktu mundur membuat versi gagal validasi; perbaikan membuatnya lolos
  perform public.import_gapeka_trips(v1, jsonb_build_array(jsonb_build_object('train_number','103','region','Daop 1','category','KA Uji',
    'stops', jsonb_build_array(jsonb_build_object('station_id',s1,'departure_s',50000), jsonb_build_object('station_id',s2,'arrival_s',40000)))));
  select status into st from public.gapeka_dataset_versions where id = v1;
  res := res || format('T2a perubahan setelah validasi mengembalikan ke draft (%s) : %s', st, case when st = 'draft' then 'PASS' else 'FAIL' end) || E'\n';
  j := public.validate_gapeka_version(v1);
  res := res || format('T2b waktu mundur terdeteksi %s : %s', j, case when (j->>'errors')::int >= 1 and j->>'status' = 'draft' then 'PASS' else 'FAIL' end) || E'\n';
  begin perform public.activate_gapeka_version(v1); ok := false; exception when others then ok := true; end;
  res := res || format('T2c aktivasi versi bermasalah ditolak : %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';
  delete from public.gapeka_trips where version_id = v1 and train_number = '103';
  j := public.validate_gapeka_version(v1);
  res := res || format('T2d setelah diperbaiki : %s', case when j->>'status' = 'validated' then 'PASS' else 'FAIL' end) || E'\n';

  -- T3: aktivasi + pembacaan publik
  j := public.activate_gapeka_version(v1, 'aktivasi uji');
  select count(*) into cnt from public.gapeka_activation_logs where version_id = v1 and action = 'activate';
  reset role;
  set local role anon;
  select count(*) into n from public.gapeka_trips;
  reset role;
  res := res || format('T3 aktif %s, log=%s, anon melihat %s perjalanan : %s', j, cnt, n, case when cnt = 1 and n = 2 then 'PASS' else 'FAIL' end) || E'\n';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  -- T4: versi aktif tidak boleh diubah
  begin update public.gapeka_trips set train_name = 'ubah' where version_id = v1; ok := false; exception when others then ok := true; end;
  begin delete from public.gapeka_trip_stops where trip_id in (select id from public.gapeka_trips where version_id = v1); ok := ok and false; exception when others then null; end;
  res := res || format('T4 versi aktif tak dapat diubah : %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';

  -- T5: draft tidak terlihat publik; pembaruan parsial menyalin perjalanan di luar cakupan
  j := public.create_gapeka_version('{"name":"Uji parsial","update_mode":"partial","effective_from":"2026-02-01"}'::jsonb,
         '[{"type":"region","value":"Daop 2"}]'::jsonb);
  v2 := (j ->> 'id')::uuid;
  perform public.import_gapeka_trips(v2, jsonb_build_array(jsonb_build_object('train_number','201','region','Daop 2','category','KA Uji',
    'stops', jsonb_build_array(jsonb_build_object('station_id',s1,'departure_s',3600), jsonb_build_object('station_id',s2,'arrival_s',7200)))));
  reset role;
  set local role anon;
  select count(*) into n from public.gapeka_trips where version_id = v2;
  reset role;
  res := res || format('T5a draft tak terlihat publik (%s) dan %s perjalanan Daop 1 disalin : %s', n, j->>'copied_trips', case when n = 0 and (j->>'copied_trips')::int = 2 then 'PASS' else 'FAIL' end) || E'\n';
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  j := public.validate_gapeka_version(v2);
  j := public.activate_gapeka_version(v2, 'parsial');
  select count(*) into n from public.gapeka_trips where version_id = v2;
  select status into st from public.gapeka_dataset_versions where id = v1;
  select count(*) into cnt from public.gapeka_dataset_versions where status = 'active';
  res := res || format('T5b parsial aktif: perjalanan=%s, v1=%s, jumlah versi aktif=%s : %s', n, st, cnt, case when n = 3 and st = 'archived' and cnt = 1 then 'PASS' else 'FAIL' end) || E'\n';

  -- T6: rollback ke versi arsip
  j := public.activate_gapeka_version(v1, 'rollback uji');
  select count(*) into cnt from public.gapeka_dataset_versions where status = 'active';
  select version_id into t1 from public.gapeka_active_dataset;
  res := res || format('T6 rollback %s : %s', j, case when j->>'action' = 'rollback' and t1 = v1 and cnt = 1 then 'PASS' else 'FAIL' end) || E'\n';

  -- T7: cakupan wajib kosong -> tidak boleh divalidasi/aktif
  j := public.create_gapeka_version('{"name":"Uji cakupan","update_mode":"full","effective_from":"2026-03-01"}'::jsonb,
         '[{"type":"region","value":"Daop 1"},{"type":"region","value":"Daop 9"}]'::jsonb);
  v3 := (j ->> 'id')::uuid;
  perform public.import_gapeka_trips(v3, jsonb_build_array(jsonb_build_object('train_number','301','region','Daop 1','category','KA Uji',
    'stops', jsonb_build_array(jsonb_build_object('station_id',s1,'departure_s',100), jsonb_build_object('station_id',s2,'arrival_s',200)))));
  j := public.validate_gapeka_version(v3);
  select count(*) into cnt from public.gapeka_validation_errors where version_id = v3 and code = 'COVERAGE_GAP';
  begin perform public.activate_gapeka_version(v3); ok := false; exception when others then ok := true; end;
  res := res || format('T7 celah cakupan terdeteksi (%s), aktivasi ditolak : %s', cnt, case when cnt = 1 and ok then 'PASS' else 'FAIL' end) || E'\n';

  -- T8: nomor KA ganda
  j := public.create_gapeka_version('{"name":"Uji ganda","update_mode":"full","effective_from":"2026-04-01"}'::jsonb, '[{"type":"region","value":"Daop 1"}]'::jsonb);
  v4 := (j ->> 'id')::uuid;
  perform public.import_gapeka_trips(v4, jsonb_build_array(
    jsonb_build_object('train_number','401','region','Daop 1','operating_days',127,'stops', jsonb_build_array(jsonb_build_object('station_id',s1,'departure_s',100), jsonb_build_object('station_id',s2,'arrival_s',200))),
    jsonb_build_object('train_number','401','region','Daop 1','operating_days',64,'stops', jsonb_build_array(jsonb_build_object('station_id',s1,'departure_s',300), jsonb_build_object('station_id',s2,'arrival_s',400)))));
  j := public.validate_gapeka_version(v4);
  select count(*) into cnt from public.gapeka_validation_errors where version_id = v4 and code = 'DUPLICATE_TRAIN';
  res := res || format('T8 KA ganda tumpang tindih terdeteksi (%s) : %s', cnt, case when cnt = 1 then 'PASS' else 'FAIL' end) || E'\n';
  reset role;

  -- T9: non-admin tidak bisa membuat/aktifkan
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', json_build_object('sub', uu, 'role', 'authenticated')::text, true);
    perform public.create_gapeka_version('{"name":"Ilegal","effective_from":"2026-01-01"}'::jsonb, '[{"type":"region","value":"X"}]'::jsonb);
    ok := false;
  exception when others then ok := true; end;
  reset role;
  res := res || format('T9 non-admin ditolak : %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';

  perform setval('private.gapeka_version_seq', 1, false);
  perform setval('private.railway_station_seq', 1, false);
  raise exception E'HASIL UJI\n%', res;
end $$;
