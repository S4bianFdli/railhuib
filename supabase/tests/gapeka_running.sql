-- Uji gapeka_running_trips. Semua di-rollback; setiap baris harus PASS.
do $$
declare
  ub uuid := '00000000-0000-0000-0000-0000000000b2';
  s1 uuid; s2 uuid; v uuid; j jsonb; res text := ''; n int; first_base int;
begin
  insert into auth.users (id, email) values (ub, 'b@test.local');
  update public.user_roles set role = 'admin' where user_id = ub;
  insert into public.railway_stations (name, geom) values ('Uji A', extensions.st_setsrid(extensions.st_makepoint(107.6,-6.9),4326)) returning id into s1;
  insert into public.railway_stations (name) values ('Uji B tanpa koordinat') returning id into s2;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  j := public.create_gapeka_version('{"name":"Uji","update_mode":"full","effective_from":"2026-01-01"}'::jsonb, '[{"type":"category","value":"K"}]'::jsonb);
  v := (j->>'id')::uuid;
  perform public.import_gapeka_trips(v, jsonb_build_array(
    jsonb_build_object('train_number','1','category','K','operating_days',127,'stops',jsonb_build_array(jsonb_build_object('station_id',s1,'departure_s',36000),jsonb_build_object('station_id',s2,'arrival_s',39600))),
    jsonb_build_object('train_number','2','category','K','operating_days',127,'stops',jsonb_build_array(jsonb_build_object('station_id',s1,'departure_s',82800),jsonb_build_object('station_id',s2,'arrival_s',90000))),
    jsonb_build_object('train_number','3','category','K','operating_days',1,'stops',jsonb_build_array(jsonb_build_object('station_id',s1,'departure_s',36000),jsonb_build_object('station_id',s2,'arrival_s',39600)))));
  j := public.validate_gapeka_version(v);
  perform public.activate_gapeka_version(v);
  reset role; set local role anon;

  j := public.gapeka_running_trips(37800, 0);   -- Senin 10:30 -> KA 1 dan KA 3
  res := res || format('R1 Senin 10:30: %s KA : %s', jsonb_array_length(j->'trips'), case when jsonb_array_length(j->'trips') = 2 then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_running_trips(37800, 1);   -- Selasa -> hanya KA 1 (KA 3 hanya Senin)
  res := res || format('R2 Selasa 10:30: %s KA (KA 3 hanya Senin) : %s', jsonb_array_length(j->'trips'), case when jsonb_array_length(j->'trips') = 1 and j->'trips'->0->>'n' = '1' then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_running_trips(3600, 1);    -- Selasa 01:00 -> KA 2 dari hari layanan Senin (lewat tengah malam), baseS 86400
  first_base := (j->'trips'->0->>'b')::int;
  res := res || format('R3 lewat tengah malam: %s KA base=%s : %s', jsonb_array_length(j->'trips'), first_base, case when jsonb_array_length(j->'trips') = 1 and first_base = 86400 and j->'trips'->0->>'n' = '2' then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_running_trips(3600, 0);    -- Senin 01:00 -> KA 2 dari Minggu (mask 127, tetap berjalan)
  res := res || format('R4 Senin 01:00: %s KA : %s', jsonb_array_length(j->'trips'), case when jsonb_array_length(j->'trips') = 1 then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_running_trips(37800, 0);
  res := res || format('R5 koordinat: ada utk stasiun berkoordinat, null utk yang tidak: %s',
    case when (select count(*) from jsonb_array_elements(j->'st') e where e->>2 is not null) = 1
          and (select count(*) from jsonb_array_elements(j->'st') e where e->>2 is null) = 1 then 'PASS' else 'FAIL' end) || E'\n';
  res := res || format('R5b tidak terpotong, total=%s truncated=%s : %s', j->>'total', j->>'truncated', case when (j->>'truncated')::boolean = false and (j->>'total')::int = 2 then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_running_trips(20000, 0);   -- tak ada yang berjalan
  res := res || format('R6 kosong bila tak ada yang berjalan: %s', case when jsonb_array_length(j->'trips') = 0 then 'PASS' else 'FAIL' end) || E'\n';
  raise exception E'HASIL\n%', res;
end $$;
