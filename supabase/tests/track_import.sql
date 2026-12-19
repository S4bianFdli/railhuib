-- Uji impor jalur, tracks_geojson, dan view konektivitas. Semua di-rollback; baris harus berakhiran PASS.
do $$
declare
  ub uuid := '00000000-0000-0000-0000-0000000000b2';
  uu uuid := '00000000-0000-0000-0000-0000000000a1';
  src uuid; out jsonb; res text := ''; n int; fc jsonb; s1 uuid; s2 uuid; c int; ok boolean;
  r1 jsonb := '[
    {"idx":0,"geometry":{"type":"MultiLineString","coordinates":[[[107.60,-6.90],[107.65,-6.92],[107.70,-6.95]]]},"osm_way_id":5001,"track_type":"double","source_reference":"way/5001"},
    {"idx":1,"geometry":{"type":"MultiLineString","coordinates":[[[110.0,-7.0],[110.1,-7.05]]]},"osm_way_id":5002,"track_type":"single"},
    {"idx":2,"geometry":{"type":"MultiLineString","coordinates":[[[10.0,50.0],[10.1,50.1]]]},"osm_way_id":5003},
    {"idx":3,"geometry":{"type":"MultiLineString","coordinates":[[[107.0,-6.0],[107.1,-6.1]]]},"osm_way_id":5004,"track_type":"aneh"}]';
begin
  insert into auth.users (id, email) values (ub, 'b@test.local'), (uu, 'a@test.local');
  update public.user_roles set role = 'admin' where user_id = ub;
  select id into src from public.geographic_data_sources where name = 'OpenStreetMap';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  out := public.import_tracks(r1, src, null, false);
  reset role;
  select count(*) into n from public.railway_tracks;
  res := res || format('T1 dry-run %s tabel=%s : %s', out->'counts', n,
    case when (out->'counts'->>'new')::int=2 and (out->'counts'->>'out_of_bounds')::int=1 and (out->'counts'->>'invalid_type')::int=1 and n=0 then 'PASS' else 'FAIL' end) || E'\n';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  out := public.import_tracks(r1, src, null, true);
  reset role;
  select count(*) into n from public.railway_tracks where geometry_status = 'incomplete' and verification_status = 'unverified' and source_id = src;
  res := res || format('T2 commit inserted=%s tersimpan=%s : %s', out->>'inserted', n, case when (out->>'inserted')::int=2 and n=2 then 'PASS' else 'FAIL' end) || E'\n';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  out := public.import_tracks(r1, src, null, true);
  reset role;
  select count(*) into n from public.railway_tracks;
  res := res || format('T3 idempoten %s total=%s : %s', out->'counts', n, case when (out->'counts'->>'exists_osm')::int=2 and (out->>'inserted')::int=0 and n=2 then 'PASS' else 'FAIL' end) || E'\n';

  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', json_build_object('sub', uu, 'role', 'authenticated')::text, true);
    perform public.import_tracks('[{"idx":0,"geometry":{"type":"MultiLineString","coordinates":[[[108.0,-7.0],[108.1,-7.1]]]},"osm_way_id":6001}]'::jsonb, src, null, true);
    ok := false;
  exception when insufficient_privilege then ok := true;
  end;
  reset role;
  res := res || format('T4 non-admin ditolak : %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';

  set local role anon;
  fc := public.tracks_geojson(107.0, -7.5, 108.0, -6.0, 0.0005);
  reset role;
  res := res || format('T5 viewport Jawa Barat (anon): %s fitur : %s', jsonb_array_length(fc->'features'),
    case when jsonb_array_length(fc->'features')=1 and fc->'features'->0->'geometry'->>'type' in ('LineString','MultiLineString') then 'PASS' else 'FAIL' end) || E'\n';
  set local role anon;
  fc := public.tracks_geojson(130.0, -2.0, 131.0, -1.0, 0);
  reset role;
  res := res || format('T6 viewport kosong: %s fitur : %s', jsonb_array_length(fc->'features'), case when jsonb_array_length(fc->'features')=0 then 'PASS' else 'FAIL' end) || E'\n';

  -- konektivitas
  insert into public.railway_stations (name, geom) values ('Uji X', extensions.st_setsrid(extensions.st_makepoint(107.6,-6.9),4326)) returning id into s1;
  insert into public.railway_stations (name, geom) values ('Uji Y', extensions.st_setsrid(extensions.st_makepoint(107.7,-6.95),4326)) returning id into s2;
  insert into public.railway_network_connections (from_station_id, to_station_id) values (s1, s2);
  set local role anon;
  select count(*) into c from public.railway_connections_public where from_station like 'STA-%';
  reset role;
  res := res || format('T7 view konektivitas publik (unresolved tanpa jalur): %s baris : %s', c, case when c=1 then 'PASS' else 'FAIL' end) || E'\n';

  perform setval('private.railway_station_seq', 1, false);
  raise exception E'HASIL UJI\n%', res;
end $$;
