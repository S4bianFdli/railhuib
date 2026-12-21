-- Uji payload gapeka_running_trips v2 (ringkas): ruas usable, arah balik, ruas ditolak/usang, batas 3000 tidak diam-diam.
do $$
declare
  ua uuid := '00000000-0000-0000-0000-0000000000c4';
  a uuid := '00000000-0000-0000-0000-000000000001'; b uuid := '00000000-0000-0000-0000-000000000002'; c uuid := '00000000-0000-0000-0000-000000000003';
  v uuid; j jsonb; res text := ''; n int; mid uuid;
begin
  insert into auth.users (id, email) values (ua, 'f@test.local'); update public.user_roles set role = 'admin' where user_id = ua;
  insert into public.railway_stations (id, name, geom) values (a,'Uji A','SRID=4326;POINT(107.0 -7.0)'),(b,'Uji B','SRID=4326;POINT(107.1 -7.0)'),(c,'Uji C','SRID=4326;POINT(107.2 -7.0)');
  insert into public.railway_route_matches (from_station_id,to_station_id,status,path,length_m,algorithm_version)
    values (a,b,'matched','SRID=4326;LINESTRING(107.0 -7.0, 107.1 -7.0)',11000,'t') returning id into mid;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  j := public.create_gapeka_version('{"name":"Uji","update_mode":"full","effective_from":"2026-01-01"}'::jsonb, '[{"type":"category","value":"K"}]'::jsonb);
  v := (j->>'id')::uuid;
  perform public.import_gapeka_trips(v, jsonb_build_array(
    jsonb_build_object('train_number','1','category','K','operating_days',127,'stops',jsonb_build_array(
      jsonb_build_object('station_id',a,'departure_s',36000), jsonb_build_object('station_id',b,'arrival_s',37000,'departure_s',37200), jsonb_build_object('station_id',c,'arrival_s',39600))),
    jsonb_build_object('train_number','2','category','K','operating_days',127,'stops',jsonb_build_array(
      jsonb_build_object('station_id',b,'departure_s',36100), jsonb_build_object('station_id',a,'arrival_s',37100)))));
  perform public.validate_gapeka_version(v); perform public.activate_gapeka_version(v);
  reset role; set local role anon;

  j := public.gapeka_running_trips(36500, 0);
  res := res || format('C1 versi payload & jumlah: v=%s trips=%s st=%s : %s', j->>'v', jsonb_array_length(j->'trips'), jsonb_array_length(j->'st'),
    case when j->>'v' = '2' and jsonb_array_length(j->'trips') = 2 and jsonb_array_length(j->'st') = 3 then 'PASS' else 'FAIL' end) || E'\n';
  res := res || format('C2 satu ruas usable di tabel legs: %s : %s', j->'legs', case when jsonb_array_length(j->'legs') = 1 and (j->'legs'->>0)::uuid = mid then 'PASS' else 'FAIL' end) || E'\n';
  -- KA 1: A->B usable (legIdx 0, tidak balik), B->C tanpa ruas (null)
  res := res || format('C3 KA1 A->B ruas=%s rev=%s ; B->C ruas=%s : %s', j->'trips'->0->'s'->0->>3, j->'trips'->0->'s'->0->>4, j->'trips'->0->'s'->1->>3,
    case when (j->'trips'->0->'s'->0->>3) = '0' and (j->'trips'->0->'s'->0->>4) = '0' and (j->'trips'->0->'s'->1->>3) is null then 'PASS' else 'FAIL' end) || E'\n';
  res := res || format('C4 KA2 B->A memakai ruas yang sama, rev=%s : %s', j->'trips'->1->'s'->0->>4,
    case when (j->'trips'->1->'s'->0->>3) = '0' and (j->'trips'->1->'s'->0->>4) = '1' then 'PASS' else 'FAIL' end) || E'\n';
  res := res || format('C5 perhentian terakhir tanpa ruas: %s', case when (j->'trips'->1->'s'->1->>3) is null then 'PASS' else 'FAIL' end) || E'\n';
  res := res || format('C6 koordinat stasiun ada di tabel st: %s', case when (j->'st'->0->>2) is not null then 'PASS' else 'FAIL' end) || E'\n';

  reset role;
  update public.railway_route_matches set review_status='rejected', reviewed_by=null where id=mid;
  set local role anon; j := public.gapeka_running_trips(36500, 0);
  res := res || format('C7 ruas ditolak tidak dikirim: %s', case when jsonb_array_length(j->'legs') = 0 and (j->'trips'->0->'s'->0->>3) is null then 'PASS' else 'FAIL' end) || E'\n';
  reset role; update public.railway_route_matches set review_status='auto', stale=true, stale_reason='t' where id=mid;
  set local role anon; j := public.gapeka_running_trips(36500, 0);
  res := res || format('C8 ruas usang tidak dikirim: %s', case when jsonb_array_length(j->'legs') = 0 then 'PASS' else 'FAIL' end) || E'\n';
  reset role; update public.railway_route_matches set stale=false, stale_reason=null, status='needs_review', reason='AMBIGUOUS' where id=mid;
  set local role anon; j := public.gapeka_running_trips(36500, 0);
  res := res || format('C9 needs_review belum disetujui tidak dikirim: %s', case when jsonb_array_length(j->'legs') = 0 then 'PASS' else 'FAIL' end) || E'\n';
  reset role; update public.railway_route_matches set review_status='approved', reviewed_by=null where id=mid;
  set local role anon; j := public.gapeka_running_trips(36500, 0);
  res := res || format('C10 needs_review yang disetujui dikirim: %s', case when jsonb_array_length(j->'legs') = 1 then 'PASS' else 'FAIL' end) || E'\n';

  raise exception E'HASIL\n%', res;
end $$;

-- Batas 3000 KA: terpotong harus ditandai (truncated=true) dan total tetap benar.
do $$
declare v uuid; j jsonb;
begin
  insert into public.railway_stations (name, geom) select 'S'||g, extensions.st_setsrid(extensions.st_makepoint(107 + g*0.01, -7),4326) from generate_series(1,5) g;
  insert into public.gapeka_dataset_versions (name, effective_from) values ('batas', '2026-01-01') returning id into v;
  insert into public.gapeka_trips (version_id, train_number, operating_days) select v, g::text, 127 from generate_series(1,3100) g;
  insert into public.gapeka_trip_stops (trip_id, seq, station_id, arrival_s, departure_s)
    select t.id, s.i, (select id from public.railway_stations order by id offset (s.i-1) limit 1), 30000 + s.i*600, 30000 + s.i*600 + 60
    from public.gapeka_trips t, generate_series(1,3) s(i) where t.version_id = v;
  update public.gapeka_dataset_versions set status = 'active' where id = v;
  insert into public.gapeka_active_dataset (version_id) values (v);
  set local role anon;
  j := public.gapeka_running_trips(31000, 0);
  raise exception 'B1 total=% truncated=% dikirim=% : %', j->>'total', j->>'truncated', jsonb_array_length(j->'trips'),
    case when (j->>'total')::int = 3100 and (j->>'truncated')::boolean and jsonb_array_length(j->'trips') = 3000 then 'PASS' else 'FAIL' end;
end $$;
