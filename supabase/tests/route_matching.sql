-- Uji route matching. Semua di-rollback; setiap baris harus PASS.
do $$
declare
  ua uuid := '00000000-0000-0000-0000-0000000000c1';
  a uuid; b uuid; c uuid; lo uuid; hi uuid; v uuid; j jsonb; res text := ''; ok boolean; n int; mid uuid; tr uuid;
  pth text := '{"type":"LineString","coordinates":[[107.60,-6.90],[107.65,-6.92],[107.70,-6.95]]}';
  len double precision; t text; trip uuid;
begin
  insert into auth.users (id, email) values (ua, 'c@test.local');
  update public.user_roles set role = 'admin' where user_id = ua;
  insert into public.railway_stations (name, geom) values ('Uji A', 'SRID=4326;POINT(107.60 -6.90)') returning id into a;
  insert into public.railway_stations (name, geom) values ('Uji B', 'SRID=4326;POINT(107.70 -6.95)') returning id into b;
  insert into public.railway_stations (name) values ('Uji C tanpa koordinat') returning id into c;
  lo := least(a, b); hi := greatest(a, b);
  if lo <> a then pth := '{"type":"LineString","coordinates":[[107.70,-6.95],[107.65,-6.92],[107.60,-6.90]]}'; end if;
  select extensions.st_length(extensions.st_geomfromgeojson(pth)::extensions.geography) into len;
  insert into public.railway_tracks (geom) values ('SRID=4326;MULTILINESTRING((107.60 -6.90, 107.65 -6.92, 107.70 -6.95))') returning id into tr;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);

  -- constraint kanonik
  begin insert into public.railway_route_matches (from_station_id, to_station_id, status, reason, algorithm_version)
    values (hi, lo, 'unmatched', 'NO_PATH', 't'); ok := false; exception when check_violation then ok := true; end;
  res := res || format('M1 pasangan non-kanonik ditolak: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin insert into public.railway_route_matches (from_station_id, to_station_id, status, algorithm_version)
    values (lo, hi, 'matched', 't'); ok := false; exception when check_violation then ok := true; end;
  res := res || format('M2 matched tanpa path ditolak: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';

  -- store_route_match
  j := public.store_route_match(jsonb_build_object('from', lo, 'to', hi, 'status', 'matched', 'path', pth::jsonb, 'lengthM', len, 'straightM', 1, 'detourRatio', 1.0,
        'trackIds', jsonb_build_array(tr), 'algorithm', 'test/1'));
  mid := (j->>'id')::uuid;
  res := res || format('M3 simpan matched valid: %s', case when mid is not null then 'PASS' else 'FAIL' end) || E'\n';
  begin perform public.store_route_match(jsonb_build_object('from', hi, 'to', lo, 'status', 'unmatched', 'reason', 'NO_PATH')); ok := false;
  exception when sqlstate '22023' then ok := true; end;
  res := res || format('M4 store non-kanonik ditolak: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin perform public.store_route_match(jsonb_build_object('from', lo, 'to', hi, 'status', 'matched', 'path', pth::jsonb, 'lengthM', len * 2)); ok := false;
  exception when sqlstate '22023' then ok := true; end;
  res := res || format('M5 panjang tak konsisten ditolak: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin perform public.store_route_match(jsonb_build_object('from', least(a,c), 'to', greatest(a,c), 'status', 'matched', 'path', pth::jsonb, 'lengthM', len)); ok := false;
  exception when sqlstate '22023' then ok := true; end;
  res := res || format('M6 rute ke stasiun tanpa koordinat ditolak: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin perform public.store_route_match(jsonb_build_object('from', lo, 'to', hi, 'status', 'matched',
     'path', '{"type":"LineString","coordinates":[[100,0],[100.1,0]]}'::jsonb, 'lengthM', 11119)); ok := false;
  exception when sqlstate '22023' then ok := true; end;
  res := res || format('M7 ujung jauh dari stasiun ditolak: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';

  -- review
  begin perform public.review_route_match(mid, 'reject', 'x'); ok := false; exception when others then ok := true; end;
  res := res || format('M8 reject tanpa alasan ditolak: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';
  perform public.review_route_match(mid, 'reject', 'geometri salah jalur');
  select review_status into t from public.railway_route_matches where id = mid;
  res := res || format('M9 reject tercatat (%s): %s', t, case when t = 'rejected' then 'PASS' else 'FAIL' end) || E'\n';
  -- hasil identik dipertahankan reviewnya
  j := public.store_route_match(jsonb_build_object('from', lo, 'to', hi, 'status', 'matched', 'path', pth::jsonb, 'lengthM', len, 'algorithm', 'test/1'));
  select review_status into t from public.railway_route_matches where id = mid;
  res := res || format('M10 re-match identik mempertahankan review (%s): %s', t, case when t = 'rejected' then 'PASS' else 'FAIL' end) || E'\n';
  perform public.review_route_match(mid, 'reset', null);

  -- riwayat
  select count(*) into n from public.geographic_change_history where entity_type = 'railway_route_matches' and entity_id = mid;
  res := res || format('M11 riwayat perubahan: %s baris : %s', n, case when n >= 3 then 'PASS' else 'FAIL' end) || E'\n';

  -- stale: stasiun digeser
  update public.railway_stations set geom = 'SRID=4326;POINT(107.601 -6.90)' where id = a;
  select stale_reason into t from public.railway_route_matches where id = mid;
  res := res || format('M12 geser stasiun -> stale (%s): %s', t, case when t = 'station_changed' then 'PASS' else 'FAIL' end) || E'\n';
  begin perform public.review_route_match(mid, 'approve', 'alasan cukup'); ok := false; exception when others then ok := true; end;
  res := res || format('M13 review rute stale ditolak: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';
  update public.railway_stations set geom = 'SRID=4326;POINT(107.60 -6.90)' where id = a;
  perform public.store_route_match(jsonb_build_object('from', lo, 'to', hi, 'status', 'matched', 'path', pth::jsonb, 'lengthM', len, 'trackIds', jsonb_build_array(tr)));
  select stale into ok from public.railway_route_matches where id = mid;
  res := res || format('M14 re-match menghapus stale: %s', case when not ok then 'PASS' else 'FAIL' end) || E'\n';

  -- stale: track dipakai diubah / dihapus
  update public.railway_tracks set geom = 'SRID=4326;MULTILINESTRING((107.60 -6.90, 107.66 -6.92, 107.70 -6.95))' where id = tr;
  select stale_reason into t from public.railway_route_matches where id = mid;
  res := res || format('M15 ubah track -> stale (%s): %s', t, case when t = 'track_changed' then 'PASS' else 'FAIL' end) || E'\n';
  perform public.store_route_match(jsonb_build_object('from', lo, 'to', hi, 'status', 'matched', 'path', pth::jsonb, 'lengthM', len, 'trackIds', jsonb_build_array(tr)));
  delete from public.railway_tracks where id = tr;
  select stale_reason into t from public.railway_route_matches where id = mid;
  res := res || format('M16 hapus track -> stale (%s): %s', t, case when t = 'track_deleted' then 'PASS' else 'FAIL' end) || E'\n';

  -- stale: track baru menggugurkan unmatched di bbox-nya
  delete from public.railway_route_matches where id = mid;
  j := public.store_route_match(jsonb_build_object('from', lo, 'to', hi, 'status', 'unmatched', 'reason', 'NO_TRACK_DATA',
        'bbox', '{"type":"Polygon","coordinates":[[[107.59,-6.96],[107.71,-6.96],[107.71,-6.89],[107.59,-6.89],[107.59,-6.96]]]}'::jsonb));
  mid := (j->>'id')::uuid;
  insert into public.railway_tracks (geom) values ('SRID=4326;MULTILINESTRING((107.60 -6.90, 107.70 -6.95))');
  select stale_reason into t from public.railway_route_matches where id = mid;
  res := res || format('M17 track baru -> unmatched stale (%s): %s', t, case when t = 'tracks_added' then 'PASS' else 'FAIL' end) || E'\n';

  -- RPC admin
  j := public.route_pairs_pending(gen_random_uuid(), 10);
  res := res || format('M18 route_pairs_pending versi kosong: %s', case when (j->>'remaining')::int = 0 then 'PASS' else 'FAIL' end) || E'\n';
  j := public.tracks_in_bbox(107.5, -7.0, 107.8, -6.8, 10);
  res := res || format('M19 tracks_in_bbox: %s fitur, truncated=%s : %s', j->>'count', j->>'truncated', case when (j->>'count')::int = 1 and (j->>'truncated')::boolean = false then 'PASS' else 'FAIL' end) || E'\n';

  -- anon: hanya usable; tak boleh RPC admin
  reset role; set local role anon;
  select count(*) into n from public.railway_route_matches;
  res := res || format('M21 anon tidak melihat unmatched/stale: %s baris : %s', n, case when n = 0 then 'PASS' else 'FAIL' end) || E'\n';
  begin perform public.route_mapping_summary(gen_random_uuid()); ok := false; exception when others then ok := true; end;
  res := res || format('M22 anon tak bisa summary admin: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';
  begin perform public.store_route_match('{}'::jsonb); ok := false; exception when others then ok := true; end;
  res := res || format('M23 anon tak bisa store_route_match: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';
  reset role;

  -- matched usable terlihat anon + geometri + view
  insert into public.railway_route_matches (from_station_id, to_station_id, status, path, bbox, length_m, algorithm_version)
    values (lo, hi, 'matched', 'SRID=4326;LINESTRING(107.60 -6.90, 107.70 -6.95)', null, len, 't')
    on conflict (from_station_id, to_station_id) do update set status='matched', reason=null, path=excluded.path, length_m=excluded.length_m, stale=false, stale_reason=null, review_status='auto'
    returning id into mid;
  set local role anon;
  select count(*) into n from public.railway_route_matches;
  res := res || format('M24 anon melihat matched usable: %s : %s', n, case when n = 1 then 'PASS' else 'FAIL' end) || E'\n';
  j := public.route_match_geometries(array[mid]);
  res := res || format('M25 geometri via RPC publik: %s', case when jsonb_array_length(j->mid::text->'c') = 2 then 'PASS' else 'FAIL' end) || E'\n';
  reset role;

  -- jadwal: A->B->C(tanpa koordinat) ; view + running trips
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  j := public.create_gapeka_version('{"name":"Uji","update_mode":"full","effective_from":"2026-01-01"}'::jsonb, '[{"type":"category","value":"K"}]'::jsonb);
  v := (j->>'id')::uuid;
  perform public.import_gapeka_trips(v, jsonb_build_array(
    jsonb_build_object('train_number','1','category','K','operating_days',127,'stops',jsonb_build_array(
      jsonb_build_object('station_id',a,'departure_s',36000), jsonb_build_object('station_id',b,'arrival_s',37000,'departure_s',37200), jsonb_build_object('station_id',c,'arrival_s',39600))),
    jsonb_build_object('train_number','2','category','K','operating_days',127,'stops',jsonb_build_array(
      jsonb_build_object('station_id',b,'departure_s',36000), jsonb_build_object('station_id',a,'arrival_s',37000)))));
  perform public.validate_gapeka_version(v);
  perform public.activate_gapeka_version(v);
  select route_status into t from public.gapeka_trip_route_status s join public.gapeka_trips x on x.id = s.trip_id where x.version_id = v and x.train_number = '1';
  res := res || format('M26 KA1 A-B cocok, B-C belum: %s : %s', t, case when t = 'partially_matched' then 'PASS' else 'FAIL' end) || E'\n';
  select route_status into t from public.gapeka_trip_route_status s join public.gapeka_trips x on x.id = s.trip_id where x.version_id = v and x.train_number = '2';
  res := res || format('M27 KA2 arah berlawanan memakai match yang sama: %s : %s', t, case when t = 'matched' then 'PASS' else 'FAIL' end) || E'\n';
  j := public.gapeka_running_trips(36500, 0);
  res := res || format('M28 running trips membawa m/rev: %s', case when (select count(*) from jsonb_array_elements(j->0->'stops') s where s->>'m' is not null) = 1 then 'PASS' else 'FAIL: ' || (j->0->'stops')::text end) || E'\n';
  j := public.route_pairs_pending(v, 10);
  res := res || format('M29 pending: %s (B-C belum ada): %s', j->>'remaining', case when (j->>'remaining')::int = 1 then 'PASS' else 'FAIL' end) || E'\n';
  j := public.route_mapping_summary(v);
  res := res || format('M30 summary: %s', case when j->'trips'->>'partially_matched' = '1' and j->'trips'->>'matched' = '1' then 'PASS' else 'FAIL: ' || j::text end) || E'\n';
  -- needs_review (belum ditinjau) -> trip needs_review
  reset role;
  update public.railway_route_matches set status = 'needs_review', reason = 'AMBIGUOUS' where id = mid;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  select route_status into t from public.gapeka_trip_route_status s join public.gapeka_trips x on x.id = s.trip_id where x.version_id = v and x.train_number = '2';
  res := res || format('M31 needs_review belum disetujui tidak usable: %s : %s', t, case when t = 'needs_review' then 'PASS' else 'FAIL' end) || E'\n';
  begin perform public.review_route_match(mid, 'approve', null); ok := false; exception when others then ok := true; end;
  res := res || format('M32 approve needs_review wajib alasan: %s', case when ok then 'PASS' else 'FAIL' end) || E'\n';
  perform public.review_route_match(mid, 'approve', 'sudah dicek manual terhadap peta');
  select route_status into t from public.gapeka_trip_route_status s join public.gapeka_trips x on x.id = s.trip_id where x.version_id = v and x.train_number = '2';
  res := res || format('M33 setelah approve menjadi usable: %s : %s', t, case when t = 'matched' then 'PASS' else 'FAIL' end) || E'\n';
  raise exception E'HASIL\n%', res;
end $$;
