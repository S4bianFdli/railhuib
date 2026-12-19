-- Uji fungsi impor stasiun (public.import_stations): dry-run, commit, idempotensi, klasifikasi konflik,
-- akses non-admin, batas ukuran. Jalankan saat tabel stasiun masih kosong / di project non-produksi.
-- Seluruh data uji di-rollback (RAISE EXCEPTION di akhir); semua baris harus berakhiran PASS.
-- Baris setval mereset penomoran STA-; HAPUS bila sudah ada stasiun nyata.

do $$
declare
  ua uuid := '00000000-0000-0000-0000-0000000000a1';
  ub uuid := '00000000-0000-0000-0000-0000000000b2';
  src uuid; bid uuid; out jsonb; res text := ''; cnt int; ok boolean; imp int;
  r1 jsonb := '[
    {"idx":0,"name":"Uji Satu","lat":-6.90,"lng":107.60,"osm_type":"node","osm_id":9001,"code":"UJS","alt_names":["Satu Alt"]},
    {"idx":1,"name":"Uji Dua","lat":-6.95,"lng":107.70,"osm_type":"node","osm_id":9002},
    {"idx":2,"name":"Uji Tiga","lat":-7.10,"lng":107.90}]';
  r2 jsonb := '[
    {"idx":0,"name":"Uji Satu","lat":-6.90,"lng":107.60,"osm_type":"node","osm_id":9001},
    {"idx":1,"name":"Stasiun Uji Dua","lat":-6.96,"lng":107.71,"osm_type":"node","osm_id":9999},
    {"idx":2,"name":"Lain","lat":-6.9003,"lng":107.6003},
    {"idx":3,"name":"Kode Bentrok","lat":-2.0,"lng":110.0,"code":"UJS"},
    {"idx":4,"name":"Baru Betul","lat":-3.0,"lng":112.0},
    {"idx":5,"name":"Uji Tiga","lat":1.0,"lng":100.0}]';
begin
  insert into auth.users (id, email) values (ua, 'a@test.local'), (ub, 'b@test.local');
  update public.user_roles set role = 'admin' where user_id = ub;
  select id into src from public.geographic_data_sources where name = 'OpenStreetMap';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  out := public.import_stations(r1, src, null, false);
  reset role;
  select count(*) into cnt from public.railway_stations;
  res := res || format('T1 dry-run: counts=%s inserted=%s tabel=%s : %s', out->'counts', out->>'inserted', cnt, case when (out->'counts'->>'new')::int=3 and (out->>'inserted')::int=0 and cnt=0 then 'PASS' else 'FAIL' end) || E'\n';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  insert into public.geographic_import_batches (source_id, status, file_name) values (src, 'processing', 'uji.geojson') returning id into bid;
  out := public.import_stations(r1, src, bid, true);
  reset role;
  select count(*) into cnt from public.railway_stations where import_batch_id = bid and source_id = src and verification_status = 'unverified';
  res := res || format('T2 commit: inserted=%s, berpenanda batch/sumber/unverified=%s : %s', out->>'inserted', cnt, case when (out->>'inserted')::int=3 and cnt=3 then 'PASS' else 'FAIL' end) || E'\n';
  select count(*) into cnt from public.railway_stations where code = 'UJS' and alt_names = array['Satu Alt'] and osm_element_id = 9001;
  res := res || format('T2b kode, alt_names, osm id tersimpan=%s : %s', cnt, case when cnt=1 then 'PASS' else 'FAIL' end) || E'\n';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  out := public.import_stations(r2, src, bid, false);
  reset role;
  res := res || format('T3 klasifikasi: %s : %s', out->'counts',
    case when (out->'counts'->>'exists_osm')::int=1 and (out->'counts'->>'possible_duplicate')::int=2
          and (out->'counts'->>'code_conflict')::int=1 and (out->'counts'->>'new')::int=2 then 'PASS' else 'FAIL' end) || E'\n';
  res := res || format('T3b detail menyebut stasiun yang cocok : %s', case when out->'details'->0->>'matched' ~ '^STA-' then 'PASS' else 'FAIL' end) || E'\n';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  out := public.import_stations(r2, src, bid, true);  imp := (out->>'inserted')::int;
  out := public.import_stations(r2, src, bid, true);
  reset role;
  select count(*) into cnt from public.railway_stations;
  res := res || format('T4 commit kedua inserted=%s, ulangi inserted=%s, total=%s : %s', imp, out->>'inserted', cnt, case when imp=2 and (out->>'inserted')::int=0 and cnt=5 then 'PASS' else 'FAIL' end) || E'\n';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  begin
    out := public.import_stations('[{"idx":0,"name":"Peretas","lat":-1,"lng":100}]'::jsonb, src, null, true);
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  reset role;
  res := res || format('T5 non-admin commit ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  begin
    out := public.import_stations((select jsonb_agg(jsonb_build_object('idx', g, 'name', 'X'||g, 'lat', -1, 'lng', 100)) from generate_series(1,1001) g), src, null, false);
    ok := false;
  exception when others then ok := sqlerrm like '%Maksimal 1000%'; end;
  res := res || format('T6a >1000 baris ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin out := public.import_stations('{"a":1}'::jsonb, src, null, false); ok := false;
  exception when others then ok := sqlerrm like '%harus berupa array%'; end;
  reset role;
  res := res || format('T6b bukan array ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';

  select count(*) into cnt from public.geographic_change_history where entity_type = 'railway_stations' and action = 'insert';
  res := res || format('T7 riwayat insert hasil impor=%s : %s', cnt, case when cnt=5 then 'PASS' else 'FAIL' end) || E'\n';

  perform setval('private.railway_station_seq', 1, false);
  raise exception E'HASIL UJI IMPOR (rollback sengaja):\n%', res;
end $$;
