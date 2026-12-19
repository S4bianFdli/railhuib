-- Uji impor tanpa koordinat + atribut (provinsi, daop/divre, status). Semua di-rollback; semua baris harus PASS.
do $$
declare
  ub uuid := '00000000-0000-0000-0000-0000000000b2';
  src uuid; out jsonb; res text := ''; g int; p text; d text; st text; n int;
  r1 jsonb := '[
    {"idx":0,"name":"Tanpa Titik","province":"Jawa Barat","daop_divre":"Daop 2","status":"Beroperasi","code":"TPT","source_reference":"STN-1"},
    {"idx":1,"name":"Dengan Titik","lat":-6.9,"lng":107.6,"province":"Jawa Barat","status":"Tidak beroperasi"},
    {"idx":2,"name":"Nama Kembar","province":"Jawa Timur"}]';
  r2 jsonb := '[
    {"idx":0,"name":"Tanpa Titik","province":"Jawa Barat"},
    {"idx":1,"name":"Nama Kembar","province":"Jawa Tengah"},
    {"idx":2,"name":"Nama Kembar","province":"Jawa Timur"},
    {"idx":3,"name":"Tanpa Titik","lat":-6.0,"lng":106.0,"province":"Jawa Barat"},
    {"idx":4,"name":"Tanpa Titik","lat":-6.0,"lng":106.0,"province":"Jawa Tengah"},
    {"idx":5,"name":"Kode Sama","code":"TPT","province":"Bali"}]';
begin
  insert into auth.users (id, email) values (ub, 'b@test.local');
  update public.user_roles set role = 'admin' where user_id = ub;
  select id into src from public.geographic_data_sources where name = 'TrackKA Master Stasiun';
  res := res || format('T0 sumber ada: %s', case when src is not null then 'PASS' else 'FAIL' end) || E'\n';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  out := public.import_stations(r1, src, null, true);
  reset role;
  select count(*) filter (where geom is null) into g from public.railway_stations;
  select province, daop_divre, status into p, d, st from public.railway_stations where name = 'Tanpa Titik';
  res := res || format('T1 commit: inserted=%s geom-null=%s atribut=%s/%s/%s : %s', out->>'inserted', g, p, d, st,
    case when (out->>'inserted')::int=3 and g=2 and p='Jawa Barat' and d='Daop 2' and st='Beroperasi' then 'PASS' else 'FAIL' end) || E'\n';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  out := public.import_stations(r2, src, null, false);
  reset role;
  -- idx0 dup (nama+provinsi sama, geom null), idx1 baru (provinsi beda), idx2 dup, idx3 dup (geom lama null, provinsi sama),
  -- idx4 baru (provinsi bertentangan), idx5 code_conflict
  res := res || format('T2 klasifikasi: %s : %s', out->'counts',
    case when (out->'counts'->>'possible_duplicate')::int=3 and (out->'counts'->>'new')::int=2 and (out->'counts'->>'code_conflict')::int=1 then 'PASS' else 'FAIL' end) || E'\n';

  select count(*) into n from public.geographic_change_history;
  res := res || format('T3 riwayat perubahan tercatat (%s): %s', n, case when n>=3 then 'PASS' else 'FAIL' end) || E'\n';

  perform setval('private.railway_station_seq', 1, false);
  raise exception E'HASIL UJI\n%', res;
end $$;
