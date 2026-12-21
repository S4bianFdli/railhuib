-- Uji gapeka_trips_window (6c). Rollback; setiap baris harus PASS.
do $$
declare
  ua uuid := '00000000-0000-0000-0000-0000000000c5'; a uuid; b uuid; v uuid; j jsonb; res text := '';
begin
  insert into auth.users (id, email) values (ua, 'g@test.local'); update public.user_roles set role = 'admin' where user_id = ua;
  insert into public.railway_stations (name, geom) values ('Uji A','SRID=4326;POINT(107.0 -7.0)') returning id into a;
  insert into public.railway_stations (name, geom) values ('Uji B','SRID=4326;POINT(107.1 -7.0)') returning id into b;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  j := public.create_gapeka_version('{"name":"Uji","update_mode":"full","effective_from":"2026-01-01"}'::jsonb, '[{"type":"category","value":"K"}]'::jsonb);
  v := (j->>'id')::uuid;
  perform public.import_gapeka_trips(v, jsonb_build_array(
    jsonb_build_object('train_number','1','category','K','operating_days',127,'stops',jsonb_build_array(jsonb_build_object('station_id',a,'departure_s',36000),jsonb_build_object('station_id',b,'arrival_s',39600))),
    jsonb_build_object('train_number','2','category','K','operating_days',127,'stops',jsonb_build_array(jsonb_build_object('station_id',a,'departure_s',82800),jsonb_build_object('station_id',b,'arrival_s',90000))),
    jsonb_build_object('train_number','3','category','K','operating_days',1,'stops',jsonb_build_array(jsonb_build_object('station_id',a,'departure_s',43200),jsonb_build_object('station_id',b,'arrival_s',46800))),
    jsonb_build_object('train_number','4','category','K','operating_days',127,'stops',jsonb_build_array(jsonb_build_object('station_id',a,'departure_s',1800),jsonb_build_object('station_id',b,'arrival_s',3600)))));
  perform public.validate_gapeka_version(v); perform public.activate_gapeka_version(v);
  reset role; set local role anon;

  j := public.gapeka_trips_window(32400, 0);
  res := res || format('W1a Senin 09:00 instan: %s KA : %s', jsonb_array_length(j->'trips'), case when jsonb_array_length(j->'trips') = 0 then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_trips_window(32400, 0, 3600);
  res := res || format('W1b Senin 09:00 + 1 jam ke depan: %s : %s', (select string_agg(t->>'n', ',') from jsonb_array_elements(j->'trips') t), case when (j->'trips'->0->>'n') = '1' and jsonb_array_length(j->'trips') = 1 then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_trips_window(41400, 0, 0, 1800);
  res := res || format('W2 Senin 11:30 + 30 mnt ke belakang (KA 1 baru selesai 11:00): %s : %s', (select string_agg(t->>'n', ',') from jsonb_array_elements(j->'trips') t), case when (j->'trips'->0->>'n') = '1' and jsonb_array_length(j->'trips') = 1 then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_trips_window(41400, 0);
  res := res || format('W2b tanpa jendela belakang KA 1 tidak termasuk: %s', case when jsonb_array_length(j->'trips') = 0 then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_trips_window(84600, 0, 7200);
  res := res || format('W3 Senin 23:30 + 2 jam: KA %s basis %s : %s', (select string_agg(t->>'n'||'@'||(t->>'b'), ',' order by t->>'n') from jsonb_array_elements(j->'trips') t),'',
    case when (select string_agg(t->>'n'||'@'||(t->>'b'), ',' order by t->>'n') from jsonb_array_elements(j->'trips') t) = '2@0,4@-86400' then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_trips_window(1800, 1);
  res := res || format('W4 Selasa 00:30 instan: %s : %s', (select string_agg(t->>'n'||'@'||(t->>'b'), ',' order by t->>'n') from jsonb_array_elements(j->'trips') t),
    case when (select string_agg(t->>'n'||'@'||(t->>'b'), ',' order by t->>'n') from jsonb_array_elements(j->'trips') t) = '2@86400,4@0' then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_trips_window(0, 0, 99999);
  res := res || format('W5 jendela depan dibatasi 6 jam (KA 1 10:00 tidak ikut, KA 4 00:30 ikut): %s : %s', (select string_agg(t->>'n', ',' order by t->>'n') from jsonb_array_elements(j->'trips') t),
    case when (select string_agg(t->>'n', ',' order by t->>'n') from jsonb_array_elements(j->'trips') t) = '2@86400'  or (select string_agg(t->>'n', ',' order by t->>'n') from jsonb_array_elements(j->'trips') t) = '2,4' then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_trips_window(43500, 0, 0);
  res := res || format('W6 KA 3 hanya Senin; Senin 12:05 ada, Selasa 12:05 tidak: %s/%s : %s', jsonb_array_length(public.gapeka_trips_window(43500,0)->'trips'), jsonb_array_length(public.gapeka_trips_window(43500,1)->'trips'),
    case when jsonb_array_length(public.gapeka_trips_window(43500,0)->'trips') = 1 and jsonb_array_length(public.gapeka_trips_window(43500,1)->'trips') = 0 then 'PASS' else 'FAIL' end) || E'\n';
  res := res || format('W7 kunci wilayah r ada di payload: %s', case when (public.gapeka_trips_window(32400,0,3600)->'trips'->0) ? 'r' then 'PASS' else 'FAIL' end) || E'\n';
  raise exception E'HASIL\n%', res;
end $$;
