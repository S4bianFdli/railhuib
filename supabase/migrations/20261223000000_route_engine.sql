-- Phase 6B-3: Railway Route Engine. ADITIF (ADD COLUMN IF NOT EXISTS / CREATE FUNCTION / CREATE OR REPLACE FUNCTION). Tanpa DROP.
-- Hasil routing menyimpan sumber, status validasi, versi dataset jaringan, jaringan (gauge), alternatif, dan tautan Admin yang dipakai.

alter table public.railway_route_matches
  add column if not exists resolution text,
  add column if not exists network text,
  add column if not exists network_version text,
  add column if not exists detail jsonb not null default '{}'::jsonb,
  add column if not exists alternatives jsonb not null default '[]'::jsonb,
  add column if not exists link_ids uuid[] not null default '{}';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'route_matches_resolution_check') then
    alter table public.railway_route_matches add constraint route_matches_resolution_check
      check (resolution is null or resolution in ('resolved', 'ambiguous', 'unresolved'));
  end if;
end $$;
create index if not exists railway_route_matches_network_idx on public.railway_route_matches (network, network_version) where not stale;

-- Keputusan Admin atas kandidat celah (hanya yang dikonfirmasi menjadi tautan graf).
alter table public.railway_track_gap_candidates
  add column if not exists point_b extensions.geometry(Point, 4326),
  add column if not exists review_note text check (review_note is null or char_length(review_note) <= 1000),
  add column if not exists reviewed_by uuid references auth.users (id) on delete set null,
  add column if not exists reviewed_at timestamptz;
create index if not exists railway_track_gap_candidates_reviewed_by_idx on public.railway_track_gap_candidates (reviewed_by);

-- Versi dataset jaringan: berubah bila jalur routable atau tautan terkonfirmasi berubah.
create function public.route_network_snapshot()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_tracks int; v_h text; v_links int; v_lh text;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  select count(*), coalesce(md5(string_agg(id::text || ':' || extract(epoch from updated_at)::text, ',' order by id)), '') into v_tracks, v_h
    from public.railway_tracks where is_routable;
  select count(*), coalesce(md5(string_agg(id::text, ',' order by id)), '') into v_links, v_lh
    from public.railway_track_gap_candidates where status = 'confirmed' and point_b is not null;
  return jsonb_build_object('tracks', v_tracks, 'links', v_links,
    'version', 'n' || v_tracks || '-l' || v_links || '-' || substr(md5(v_h || v_lh), 1, 10));
end $$;
revoke all on function public.route_network_snapshot() from public, anon;
grant execute on function public.route_network_snapshot() to authenticated;

-- Halaman jalur routable (keyset) untuk membangun graf di server; tanpa batas bbox.
create function public.route_graph_tracks(p_after uuid default null, p_limit integer default 500)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r jsonb; n int; last uuid;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  p_limit := least(greatest(coalesce(p_limit, 500), 1), 1000);
  select coalesce(jsonb_agg(q.f order by q.id), '[]'::jsonb), count(*), (array_agg(q.id order by q.id desc))[1] into r, n, last from (
    select t.id, jsonb_build_object('id', t.id, 'source', t.source_id, 'network', coalesce(t.network, 'unknown'), 'infraClass', t.infra_class,
             'geometry', extensions.st_asgeojson(t.geom, 8)::jsonb) as f
    from public.railway_tracks t where t.is_routable and (p_after is null or t.id > p_after) order by t.id limit p_limit
  ) q;
  return jsonb_build_object('features', r, 'count', n, 'last', last);
end $$;
revoke all on function public.route_graph_tracks(uuid, integer) from public, anon;
grant execute on function public.route_graph_tracks(uuid, integer) to authenticated;

-- Tautan terkonfirmasi Admin (titik a pada ujung jalur -> titik b pada jalur lain).
create function public.route_network_links()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id,
      'a', jsonb_build_array(extensions.st_x(c.point_a), extensions.st_y(c.point_a)),
      'b', jsonb_build_array(extensions.st_x(c.point_b), extensions.st_y(c.point_b))) order by c.id)
    from public.railway_track_gap_candidates c where c.status = 'confirmed' and c.point_b is not null), '[]'::jsonb);
end $$;
revoke all on function public.route_network_links() from public, anon;
grant execute on function public.route_network_links() to authenticated;

-- Daftar kandidat celah untuk ditinjau (konektivitas meragukan).
create function public.list_gap_candidates(p_source uuid, p_status text default 'review', p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r jsonb; total int;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  if p_status not in ('review', 'dismissed', 'confirmed') then raise exception 'Status tidak dikenal' using errcode = '22023'; end if;
  p_limit := least(greatest(coalesce(p_limit, 50), 1), 200);
  select count(*) into total from public.railway_track_gap_candidates where source_id = p_source and status = p_status;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'status', c.status, 'distance_m', round(c.distance_m::numeric, 2),
      'lng', extensions.st_x(c.point_a), 'lat', extensions.st_y(c.point_a),
      'a', jsonb_build_object('osm_id', a.osm_id, 'name', a.name, 'infra_class', a.infra_class, 'component', a.component_id, 'routing', a.routing_status),
      'b', jsonb_build_object('osm_id', b.osm_id, 'name', b.name, 'infra_class', b.infra_class, 'component', b.component_id, 'routing', b.routing_status),
      'review_note', c.review_note, 'reviewed_at', c.reviewed_at) order by c.distance_m, c.id), '[]'::jsonb) into r
  from (select * from public.railway_track_gap_candidates where source_id = p_source and status = p_status order by distance_m, id limit p_limit offset greatest(p_offset, 0)) c
  join public.railway_track_staging a on a.id = c.staging_a join public.railway_track_staging b on b.id = c.staging_b;
  return jsonb_build_object('total', total, 'items', r);
end $$;
revoke all on function public.list_gap_candidates(uuid, text, integer, integer) from public, anon;
grant execute on function public.list_gap_candidates(uuid, text, integer, integer) to authenticated;

-- Keputusan Admin. Konfirmasi => tautan eksplisit di graf (titik b = titik terdekat pada jalur B, <= 15 m); tidak pernah otomatis.
create function public.review_gap_candidate(p_id uuid, p_decision text, p_note text default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare c public.railway_track_gap_candidates; gb extensions.geometry; pb extensions.geometry; d double precision; staled int := 0;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  if p_decision not in ('confirm', 'dismiss', 'reset') then raise exception 'Keputusan tidak dikenal' using errcode = '22023'; end if;
  select * into c from public.railway_track_gap_candidates where id = p_id for update;
  if not found then raise exception 'Kandidat tidak ditemukan' using errcode = 'P0002'; end if;
  if p_decision <> 'reset' and char_length(coalesce(btrim(p_note), '')) < 5 then raise exception 'Keputusan wajib disertai alasan (min. 5 karakter).' using errcode = '22023'; end if;
  if p_decision = 'confirm' then
    select geom into gb from public.railway_track_staging where id = c.staging_b;
    pb := extensions.st_closestpoint(gb, c.point_a);
    d := extensions.st_distance(pb::extensions.geography, c.point_a::extensions.geography);
    if d > 15 then raise exception 'Jarak tautan % m melebihi batas 15 m; tidak dapat dikonfirmasi.', round(d::numeric, 1) using errcode = '22023'; end if;
    update public.railway_track_gap_candidates set status = 'confirmed', point_b = pb, review_note = p_note, reviewed_by = (select auth.uid()), reviewed_at = now() where id = p_id;
  elsif p_decision = 'dismiss' then
    update public.railway_track_gap_candidates set status = 'dismissed', point_b = null, review_note = p_note, reviewed_by = (select auth.uid()), reviewed_at = now() where id = p_id;
  else
    update public.railway_track_gap_candidates set status = 'review', point_b = null, review_note = null, reviewed_by = null, reviewed_at = null where id = p_id;
  end if;
  -- hasil rute di sekitar titik ini tidak lagi mutakhir
  update public.railway_route_matches set stale = true, stale_reason = 'LINK_REVIEW_CHANGED'
    where not stale and bbox is not null and extensions.st_intersects(bbox, c.point_a);
  get diagnostics staled = row_count;
  return jsonb_build_object('id', p_id, 'decision', p_decision, 'stale_matches', staled);
end $$;
revoke all on function public.review_gap_candidate(uuid, text, text) from public, anon;
grant execute on function public.review_gap_candidate(uuid, text, text) to authenticated;

-- tracks_in_bbox: tambahkan network & infra_class (kompatibel mundur; kunci lama tetap ada).
create or replace function public.tracks_in_bbox(
  p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision,
  p_limit integer default 20000
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r jsonb; n int;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  p_limit := least(greatest(p_limit, 1), 50000);
  select coalesce(jsonb_agg(f), '[]'::jsonb), count(*) into r, n from (
    select jsonb_build_object('id', t.id, 'source', t.source_id, 'network', coalesce(t.network, 'unknown'), 'infraClass', t.infra_class,
             'geometry', extensions.st_asgeojson(t.geom, 7)::jsonb) as f
    from public.railway_tracks t
    where t.is_routable and extensions.st_intersects(t.geom, extensions.st_makeenvelope(p_min_lng, p_min_lat, p_max_lng, p_max_lat, 4326))
    order by t.id limit p_limit + 1
  ) q;
  if n > p_limit then return jsonb_build_object('truncated', true, 'features', '[]'::jsonb, 'count', n); end if;
  return jsonb_build_object('truncated', false, 'features', r, 'count', n);
end $$;

-- store_route_match: sama seperti sebelumnya + kolom engine v2 (jaringan, versi dataset, alternatif, tautan, resolusi, detail).
create or replace function public.store_route_match(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  a uuid := (p ->> 'from')::uuid; b uuid := (p ->> 'to')::uuid;
  st text := p ->> 'status'; rs text := p ->> 'reason';
  g extensions.geometry; bb extensions.geometry; len double precision; ex public.railway_route_matches; keep boolean := false;
  geom_a extensions.geometry; geom_b extensions.geometry; id_out uuid;
  res text := coalesce(p ->> 'resolution', case when p ->> 'status' = 'matched' then 'resolved' when p ->> 'reason' = 'AMBIGUOUS' then 'ambiguous' else 'unresolved' end);
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  if a is null or b is null or a >= b then raise exception 'Pasangan harus kanonik (from < to).' using errcode = '22023'; end if;
  if res not in ('resolved', 'ambiguous', 'unresolved') then raise exception 'Resolusi tidak dikenal' using errcode = '22023'; end if;
  if p ? 'path' and p -> 'path' <> 'null'::jsonb then
    g := extensions.st_setsrid(extensions.st_geomfromgeojson(p ->> 'path'), 4326);
    if extensions.geometrytype(g) <> 'LINESTRING' or not extensions.st_isvalid(g) then raise exception 'Geometri rute harus LineString valid.' using errcode = '22023'; end if;
    len := extensions.st_length(g::extensions.geography);
    if abs(len - coalesce((p ->> 'lengthM')::double precision, -1)) > greatest(5, len * 0.02) then
      raise exception 'Panjang rute tidak konsisten dengan geometri.' using errcode = '22023';
    end if;
    select geom into geom_a from public.railway_stations where id = a;
    select geom into geom_b from public.railway_stations where id = b;
    if geom_a is null or geom_b is null then raise exception 'Stasiun tanpa koordinat tidak dapat memiliki rute.' using errcode = '22023'; end if;
    if extensions.st_distance(extensions.st_startpoint(g)::extensions.geography, geom_a::extensions.geography) > 1000
       or extensions.st_distance(extensions.st_endpoint(g)::extensions.geography, geom_b::extensions.geography) > 1000 then
      raise exception 'Ujung rute terlalu jauh dari stasiun.' using errcode = '22023';
    end if;
  end if;
  if p ? 'bbox' and p -> 'bbox' <> 'null'::jsonb then bb := extensions.st_setsrid(extensions.st_geomfromgeojson(p ->> 'bbox'), 4326); end if;

  select * into ex from public.railway_route_matches where from_station_id = a and to_station_id = b;
  if found and ex.status = st and ex.reason is not distinct from rs
     and md5(coalesce(ex.path::text, '')) = md5(coalesce(g::text, '')) and ex.review_status <> 'auto' then keep := true; end if;

  insert into public.railway_route_matches as m (from_station_id, to_station_id, status, reason, path, bbox, length_m, straight_m, detour_ratio,
      snap_from_m, snap_to_m, track_ids, source_ids, algorithm_version, params, stale, stale_reason, matched_at,
      resolution, network, network_version, detail, alternatives, link_ids)
  values (a, b, st, rs, g, bb, len, (p ->> 'straightM')::double precision, (p ->> 'detourRatio')::double precision,
      (p ->> 'snapFromM')::double precision, (p ->> 'snapToM')::double precision,
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p -> 'trackIds', '[]'::jsonb)) x), '{}'),
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p -> 'sourceIds', '[]'::jsonb)) x), '{}'),
      coalesce(p ->> 'algorithm', 'unknown'), coalesce(p -> 'params', '{}'::jsonb), false, null, now(),
      res, p ->> 'network', p ->> 'networkVersion', coalesce(p -> 'detail', '{}'::jsonb), coalesce(p -> 'alternatives', '[]'::jsonb),
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p -> 'linkIds', '[]'::jsonb)) x), '{}'))
  on conflict (from_station_id, to_station_id) do update set
      status = excluded.status, reason = excluded.reason, path = excluded.path, bbox = excluded.bbox, length_m = excluded.length_m,
      straight_m = excluded.straight_m, detour_ratio = excluded.detour_ratio, snap_from_m = excluded.snap_from_m, snap_to_m = excluded.snap_to_m,
      track_ids = excluded.track_ids, source_ids = excluded.source_ids, algorithm_version = excluded.algorithm_version, params = excluded.params,
      resolution = excluded.resolution, network = excluded.network, network_version = excluded.network_version, detail = excluded.detail,
      alternatives = excluded.alternatives, link_ids = excluded.link_ids,
      stale = false, stale_reason = null, matched_at = now(),
      review_status = case when keep then m.review_status else 'auto' end,
      reviewed_by = case when keep then m.reviewed_by else null end,
      reviewed_at = case when keep then m.reviewed_at else null end,
      review_note = case when keep then m.review_note else null end
  returning id into id_out;
  return jsonb_build_object('id', id_out, 'status', st, 'resolution', res, 'reviewKept', keep);
end $$;
