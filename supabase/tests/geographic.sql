-- Uji integritas & keamanan skema geografis (Phase 3a).
-- Jalankan HANYA saat tabel geografis masih kosong / di project non-produksi.
-- Seluruh data uji (nama "Uji ...", koordinat acak) dibuat dalam satu transaksi yang SENGAJA
-- digagalkan di akhir (RAISE EXCEPTION) sehingga di-rollback. Hasil tampil di pesan error;
-- semua baris harus berakhiran PASS.
-- Sequence tidak ikut rollback, jadi di akhir direset agar stasiun nyata pertama tetap STA-0001.
-- (Jika sudah ada stasiun nyata, HAPUS baris setval di bawah.)

do $$
declare
  ua uuid := '00000000-0000-0000-0000-0000000000a1';
  ub uuid := '00000000-0000-0000-0000-0000000000b2';
  s1 uuid; s2 uuid; s3 uuid; tr uuid;
  res text := '';
  n int; cnt int; r text; ok boolean; pid text; lat float8; lng float8; nn text;
begin
  insert into auth.users (id, email) values (ua, 'a@test.local'), (ub, 'b@test.local');
  update public.user_roles set role = 'admin' where user_id = ub;   -- bootstrap admin (postgres)

  -- Admin insert 3 stasiun
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  insert into public.railway_stations (name, code, geom, osm_element_type, osm_element_id)
    values ('Stasiun Uji Alpha', 'UJA', 'SRID=4326;POINT(107.60 -6.90)', 'node', 111) returning id, public_id, name_normalized into s1, pid, nn;
  insert into public.railway_stations (name, geom) values ('Uji Beta', 'SRID=4326;POINT(107.70 -6.95)') returning id into s2;
  insert into public.railway_stations (name) values ('Uji Gamma Tanpa Koordinat') returning id into s3;
  reset role;
  res := res || format('T1 admin insert, public_id=%s, name_normalized=%s : %s', pid, nn, case when pid ~ '^STA-\d{4,}$' and nn = 'uji alpha' then 'PASS' else 'FAIL' end) || E'\n';
  select count(*) into cnt from public.railway_stations where geom is null;
  res := res || format('T13 stasiun tanpa koordinat diperbolehkan -> %s : %s', cnt, case when cnt=1 then 'PASS' else 'FAIL' end) || E'\n';

  -- Anon
  set local role anon;
  select count(*) into cnt from public.railway_stations;
  select latitude, longitude into lat, lng from public.railway_stations_public where id = s1;
  begin insert into public.railway_stations (name) values ('Hack'); ok := false;
  exception when insufficient_privilege then ok := true; end;
  reset role;
  res := res || format('T2 anon baca=%s, insert ditolak=%s : %s', cnt, ok, case when cnt=3 and ok then 'PASS' else 'FAIL' end) || E'\n';
  res := res || format('T7 view publik lat/lng = %s / %s : %s', lat, lng, case when lat=-6.9 and lng=107.6 then 'PASS' else 'FAIL' end) || E'\n';

  -- User biasa
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  begin insert into public.railway_stations (name) values ('Hack User'); ok := false;
  exception when insufficient_privilege then ok := true; end;
  update public.railway_stations set name = 'Dibajak' where id = s1;
  get diagnostics n = row_count;
  delete from public.railway_stations where id = s2;
  declare del_n int; hist int; begin
    get diagnostics del_n = row_count;
    select count(*) into hist from public.geographic_change_history;
    reset role;
    res := res || format('T3 user biasa: insert ditolak=%s, update=%s, delete=%s : %s', ok, n, del_n, case when ok and n=0 and del_n=0 then 'PASS' else 'FAIL' end) || E'\n';
    res := res || format('T11a user biasa baca change_history -> %s : %s', hist, case when hist=0 then 'PASS' else 'FAIL' end) || E'\n';
  end;

  -- Validasi & integritas (admin)
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  begin insert into public.railway_stations (name, geom) values ('Uji Tertukar', 'SRID=4326;POINT(-6.9 107.6)'); ok := false;
  exception when check_violation then ok := true; end;
  res := res || format('T4 lat/lng tertukar ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin insert into public.railway_stations (name, code) values ('Uji Kode Dobel', 'UJA'); ok := false;
  exception when unique_violation then ok := true; end;
  res := res || format('T5a kode duplikat ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin insert into public.railway_stations (name, osm_element_type, osm_element_id) values ('Uji OSM Dobel', 'node', 111); ok := false;
  exception when unique_violation then ok := true; end;
  res := res || format('T5b OSM id duplikat ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin insert into public.railway_stations (name, code) values ('Uji Kode Kecil', 'abc'); ok := false;
  exception when check_violation then ok := true; end;
  res := res || format('T5c format kode salah ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin insert into public.railway_stations (name, osm_element_type) values ('Uji OSM Setengah', 'node'); ok := false;
  exception when check_violation then ok := true; end;
  res := res || format('T5d osm type tanpa id ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';

  -- Pencari duplikat
  select count(*) filter (where reason = 'lokasi_berdekatan') into n
    from public.find_possible_duplicate_stations('Nama Lain Sekali', 107.6005, -6.9005, 300);
  res := res || format('T8a titik <300m -> lokasi_berdekatan=%s : %s', n, case when n=1 then 'PASS' else 'FAIL' end) || E'\n';
  select count(*) into cnt from public.find_possible_duplicate_stations('Nama Lain Sekali', 107.65, -6.90, 300);
  res := res || format('T8b titik ~5km -> %s : %s', cnt, case when cnt=0 then 'PASS' else 'FAIL' end) || E'\n';
  select count(*) into cnt from public.find_possible_duplicate_stations('STASIUN Uji Alpha');
  res := res || format('T8c nama sama beda penulisan -> %s : %s', cnt, case when cnt=1 then 'PASS' else 'FAIL' end) || E'\n';

  -- Track & konektivitas
  begin insert into public.railway_tracks (geom) values ('SRID=4326;MULTILINESTRING((10 50, 11 51))'); ok := false;
  exception when check_violation then ok := true; end;
  res := res || format('T10a geometri di luar Indonesia ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  insert into public.railway_tracks (geom, from_station_id, to_station_id, track_type)
    values ('SRID=4326;MULTILINESTRING((107.60 -6.90, 107.65 -6.92, 107.70 -6.95))', s1, s2, 'double') returning id into tr;
  begin insert into public.railway_network_connections (from_station_id, to_station_id, geometry_status) values (s1, s2, 'complete'); ok := false;
  exception when check_violation then ok := true; end;
  res := res || format('T9a koneksi tanpa track berstatus complete ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin insert into public.railway_network_connections (from_station_id, to_station_id) values (s1, s1); ok := false;
  exception when check_violation then ok := true; end;
  res := res || format('T9b self-loop ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  insert into public.railway_network_connections (from_station_id, to_station_id) values (s1, s2);
  begin insert into public.railway_network_connections (from_station_id, to_station_id) values (s1, s2); ok := false;
  exception when unique_violation then ok := true; end;
  res := res || format('T9c edge duplikat (track NULL) ditolak=%s : %s', ok, case when ok then 'PASS' else 'FAIL' end) || E'\n';
  insert into public.railway_network_connections (from_station_id, to_station_id, track_id, geometry_status, line_type)
    values (s1, s2, tr, 'complete', 'double');

  -- Riwayat + audit
  update public.railway_stations set province = 'Uji Provinsi' where id = s1;
  update public.railway_stations set province = 'Uji Provinsi' where id = s1;   -- tanpa perubahan
  declare hist_n int; aud_n int; geomfree boolean; hist_admin int; begin
    select count(*) into hist_n from public.geographic_change_history where entity_id = s1 and action = 'update';
    select count(*) into aud_n from public.audit_logs where entity_id = s1::text and action = 'railway_stations.update' and actor_id = ub;
    select (after_data ? 'geom_md5') and not (after_data ? 'geom') into geomfree
      from public.geographic_change_history where entity_id = tr and action = 'insert';
    select count(*) into hist_admin from public.geographic_change_history;
    reset role;
    res := res || format('T6a update nyata tercatat riwayat=%s audit=%s (no-op tidak dicatat) : %s', hist_n, aud_n, case when hist_n=1 and aud_n=1 then 'PASS' else 'FAIL' end) || E'\n';
    res := res || format('T10b riwayat jalur menyimpan hash=%s : %s', geomfree, case when geomfree then 'PASS' else 'FAIL' end) || E'\n';
    res := res || format('T11b admin baca change_history -> %s : %s', hist_admin, case when hist_admin>=6 then 'PASS' else 'FAIL' end) || E'\n';
  end;

  -- Hapus stasiun -> riwayat delete + cascade koneksi
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  delete from public.railway_stations where id = s2;
  reset role;
  select count(*) into cnt from public.geographic_change_history where entity_id = s2 and action = 'delete';
  select count(*) into n from public.railway_network_connections where to_station_id = s2;
  res := res || format('T14 hapus stasiun -> riwayat delete=%s, koneksi sisa=%s : %s', cnt, n, case when cnt=1 and n=0 then 'PASS' else 'FAIL' end) || E'\n';

  perform setval('private.railway_station_seq', 1, false);
  raise exception E'HASIL UJI GEOGRAFIS (rollback sengaja):\n%', res;
end $$;
