-- Phase 6b: penyimpanan persisten hasil route matching (pasangan stasiun berurutan di GAPEKA -> geometri rel nyata).
-- Tidak ada geometri pengganti: pasangan tanpa jalur terverifikasi disimpan sebagai unmatched/needs_review tanpa path usable.
create table public.railway_route_matches (
  id              uuid primary key default gen_random_uuid(),
  from_station_id uuid not null references public.railway_stations (id) on delete cascade,
  to_station_id   uuid not null references public.railway_stations (id) on delete cascade,
  status          text not null check (status in ('matched', 'unmatched', 'needs_review')),
  reason          text check (reason in (
                    'NO_COORDS_FROM', 'NO_COORDS_TO', 'FROM_NOT_ON_TRACK', 'TO_NOT_ON_TRACK',
                    'NO_TRACK_DATA', 'NO_PATH', 'PATH_IMPLAUSIBLE', 'AMBIGUOUS', 'TRACKS_TRUNCATED')),
  path            extensions.geometry(LineString, 4326),
  bbox            extensions.geometry(Polygon, 4326),
  length_m        double precision check (length_m is null or length_m >= 0),
  straight_m      double precision check (straight_m is null or straight_m >= 0),
  detour_ratio    double precision,
  snap_from_m     double precision,
  snap_to_m       double precision,
  track_ids       uuid[] not null default '{}',
  source_ids      uuid[] not null default '{}',
  algorithm_version text not null,
  params          jsonb not null default '{}'::jsonb,
  stale           boolean not null default false,
  stale_reason    text,
  review_status   text not null default 'auto' check (review_status in ('auto', 'approved', 'rejected')),
  reviewed_by     uuid references auth.users (id) on delete set null,
  reviewed_at     timestamptz,
  review_note     text check (review_note is null or char_length(review_note) <= 1000),
  matched_at      timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint route_matches_canonical check (from_station_id < to_station_id),
  constraint route_matches_unique_pair unique (from_station_id, to_station_id),
  constraint route_matches_matched_has_path check (status <> 'matched' or (path is not null and reason is null)),
  constraint route_matches_unmatched_no_path check (status <> 'unmatched' or (path is null and reason is not null)),
  constraint route_matches_review_has_reason check (status <> 'needs_review' or reason is not null),
  constraint route_matches_reviewer_consistent check (
    (review_status = 'auto' and reviewed_by is null) or review_status <> 'auto')
);
create index railway_route_matches_to_idx on public.railway_route_matches (to_station_id);
create index railway_route_matches_status_idx on public.railway_route_matches (status, review_status) where not stale;
create index railway_route_matches_stale_idx on public.railway_route_matches (stale) where stale;
create index railway_route_matches_bbox_idx on public.railway_route_matches using gist (bbox);
create index railway_route_matches_tracks_idx on public.railway_route_matches using gin (track_ids);
create index railway_route_matches_reviewed_by_idx on public.railway_route_matches (reviewed_by);

create trigger railway_route_matches_updated before update on public.railway_route_matches
  for each row execute function private.set_updated_at();

create function private.route_match_usable(p_status text, p_review text, p_stale boolean)
returns boolean language sql immutable parallel safe
as $$ select not p_stale and ((p_status = 'matched' and p_review <> 'rejected') or (p_status = 'needs_review' and p_review = 'approved')) $$;
grant execute on function private.route_match_usable(text, text, boolean) to anon, authenticated;

alter table public.railway_route_matches enable row level security;
revoke all on public.railway_route_matches from anon, authenticated;
grant select on public.railway_route_matches to anon, authenticated;
grant insert, update, delete on public.railway_route_matches to authenticated;

create policy route_matches_select_anon on public.railway_route_matches for select to anon
  using (private.route_match_usable(status, review_status, stale));
create policy route_matches_select_auth on public.railway_route_matches for select to authenticated
  using (private.route_match_usable(status, review_status, stale) or (select private.is_admin()));
create policy route_matches_insert_admin on public.railway_route_matches for insert to authenticated
  with check ((select private.is_admin()));
create policy route_matches_update_admin on public.railway_route_matches for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy route_matches_delete_admin on public.railway_route_matches for delete to authenticated
  using ((select private.is_admin()));

create or replace function private.log_geo_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare b jsonb; a jsonb; eid uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then b := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then a := to_jsonb(new); end if;
  if tg_table_name = 'railway_tracks' then
    if b is not null then b := (b - 'geom') || jsonb_build_object('geom_md5', md5(old.geom::text)); end if;
    if a is not null then a := (a - 'geom') || jsonb_build_object('geom_md5', md5(new.geom::text)); end if;
  end if;
  if tg_table_name = 'railway_route_matches' then
    if b is not null then b := (b - 'path' - 'bbox') || jsonb_build_object('path_md5', md5(coalesce(old.path::text, ''))); end if;
    if a is not null then a := (a - 'path' - 'bbox') || jsonb_build_object('path_md5', md5(coalesce(new.path::text, ''))); end if;
  end if;
  if tg_op = 'UPDATE' and (b - 'updated_at') = (a - 'updated_at') then return null; end if;
  eid := coalesce((a ->> 'id')::uuid, (b ->> 'id')::uuid);
  insert into public.geographic_change_history (entity_type, entity_id, action, before_data, after_data, changed_by)
  values (tg_table_name, eid, lower(tg_op), b, a, (select auth.uid()));
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data)
  values ((select auth.uid()), tg_table_name || '.' || lower(tg_op), tg_table_name, eid::text, b, a);
  return null;
end;
$$;
revoke all on function private.log_geo_change() from public, anon, authenticated;
create trigger railway_route_matches_log after insert or update or delete on public.railway_route_matches
  for each row execute function private.log_geo_change();

-- Invalidasi: perubahan track / stasiun menandai hasil terkait usang (stale) sehingga tidak ditampilkan.
create function private.route_stale_on_tracks_insert() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.railway_route_matches m set stale = true, stale_reason = 'tracks_added'
  where not m.stale and m.status <> 'matched'
    and exists (select 1 from new_rows n where extensions.st_intersects(n.geom, m.bbox));
  return null;
end $$;
create function private.route_stale_on_tracks_update() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.railway_route_matches m set stale = true, stale_reason = 'track_changed'
  where not m.stale and (m.track_ids && (select coalesce(array_agg(o.id), '{}') from old_rows o)
     or (m.status <> 'matched' and exists (select 1 from new_rows n where extensions.st_intersects(n.geom, m.bbox))));
  return null;
end $$;
create function private.route_stale_on_tracks_delete() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.railway_route_matches m set stale = true, stale_reason = 'track_deleted'
  where not m.stale and m.track_ids && (select coalesce(array_agg(o.id), '{}') from old_rows o);
  return null;
end $$;
create function private.route_stale_on_station_move() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.railway_route_matches set stale = true, stale_reason = 'station_changed'
  where not stale and (from_station_id = new.id or to_station_id = new.id);
  return new;
end $$;
revoke all on function private.route_stale_on_tracks_insert(), private.route_stale_on_tracks_update(),
  private.route_stale_on_tracks_delete(), private.route_stale_on_station_move() from public, anon, authenticated;

create trigger railway_tracks_stale_ins after insert on public.railway_tracks
  referencing new table as new_rows for each statement execute function private.route_stale_on_tracks_insert();
create trigger railway_tracks_stale_upd after update on public.railway_tracks
  referencing old table as old_rows new table as new_rows for each statement execute function private.route_stale_on_tracks_update();
create trigger railway_tracks_stale_del after delete on public.railway_tracks
  referencing old table as old_rows for each statement execute function private.route_stale_on_tracks_delete();
create trigger railway_stations_route_stale after update of geom on public.railway_stations
  for each row when (old.geom is distinct from new.geom) execute function private.route_stale_on_station_move();

create function public.tracks_in_bbox(
  p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision,
  p_limit integer default 20000
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r jsonb; n int;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  p_limit := least(greatest(p_limit, 1), 50000);
  select coalesce(jsonb_agg(f), '[]'::jsonb), count(*) into r, n from (
    select jsonb_build_object('id', t.id, 'source', t.source_id, 'geometry', extensions.st_asgeojson(t.geom, 7)::jsonb) as f
    from public.railway_tracks t
    where extensions.st_intersects(t.geom, extensions.st_makeenvelope(p_min_lng, p_min_lat, p_max_lng, p_max_lat, 4326))
    order by t.id limit p_limit + 1
  ) q;
  if n > p_limit then
    return jsonb_build_object('truncated', true, 'features', '[]'::jsonb, 'count', n);
  end if;
  return jsonb_build_object('truncated', false, 'features', r, 'count', n);
end $$;
grant execute on function public.tracks_in_bbox(double precision, double precision, double precision, double precision, integer) to authenticated;

create function public.route_pairs_pending(p_version uuid, p_limit integer default 20)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r jsonb; remaining int;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  with pairs as (
    select distinct least(l.s, l.nx) as a, greatest(l.s, l.nx) as b
    from (
      select s.station_id as s, lead(s.station_id) over (partition by s.trip_id order by s.seq) as nx
      from public.gapeka_trips t join public.gapeka_trip_stops s on s.trip_id = t.id
      where t.version_id = p_version
    ) l
    where l.nx is not null and l.s <> l.nx
  ), pending as (
    select p.a, p.b from pairs p
    where not exists (select 1 from public.railway_route_matches m where m.from_station_id = p.a and m.to_station_id = p.b and not m.stale)
  )
  select (select count(*) from pending),
         coalesce((select jsonb_agg(jsonb_build_object(
             'a', q.a, 'b', q.b,
             'aInfo', jsonb_build_object('publicId', sa.public_id, 'name', sa.name, 'lng', extensions.st_x(sa.geom), 'lat', extensions.st_y(sa.geom)),
             'bInfo', jsonb_build_object('publicId', sb.public_id, 'name', sb.name, 'lng', extensions.st_x(sb.geom), 'lat', extensions.st_y(sb.geom))))
           from (select * from pending order by a, b limit least(greatest(p_limit, 1), 200)) q
           join public.railway_stations sa on sa.id = q.a join public.railway_stations sb on sb.id = q.b), '[]'::jsonb)
    into remaining, r;
  return jsonb_build_object('remaining', remaining, 'pairs', r);
end $$;
grant execute on function public.route_pairs_pending(uuid, integer) to authenticated;

create function public.store_route_match(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  a uuid := (p ->> 'from')::uuid; b uuid := (p ->> 'to')::uuid;
  st text := p ->> 'status'; rs text := p ->> 'reason';
  g extensions.geometry; bb extensions.geometry; len double precision; ex public.railway_route_matches; keep boolean := false;
  geom_a extensions.geometry; geom_b extensions.geometry; id_out uuid;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  if a is null or b is null or a >= b then raise exception 'Pasangan harus kanonik (from < to).' using errcode = '22023'; end if;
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
      snap_from_m, snap_to_m, track_ids, source_ids, algorithm_version, params, stale, stale_reason, matched_at)
  values (a, b, st, rs, g, bb, len, (p ->> 'straightM')::double precision, (p ->> 'detourRatio')::double precision,
      (p ->> 'snapFromM')::double precision, (p ->> 'snapToM')::double precision,
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p -> 'trackIds', '[]'::jsonb)) x), '{}'),
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p -> 'sourceIds', '[]'::jsonb)) x), '{}'),
      coalesce(p ->> 'algorithm', 'unknown'), coalesce(p -> 'params', '{}'::jsonb), false, null, now())
  on conflict (from_station_id, to_station_id) do update set
      status = excluded.status, reason = excluded.reason, path = excluded.path, bbox = excluded.bbox, length_m = excluded.length_m,
      straight_m = excluded.straight_m, detour_ratio = excluded.detour_ratio, snap_from_m = excluded.snap_from_m, snap_to_m = excluded.snap_to_m,
      track_ids = excluded.track_ids, source_ids = excluded.source_ids, algorithm_version = excluded.algorithm_version, params = excluded.params,
      stale = false, stale_reason = null, matched_at = now(),
      review_status = case when keep then m.review_status else 'auto' end,
      reviewed_by = case when keep then m.reviewed_by else null end,
      reviewed_at = case when keep then m.reviewed_at else null end,
      review_note = case when keep then m.review_note else null end
  returning id into id_out;
  return jsonb_build_object('id', id_out, 'status', st, 'reviewKept', keep);
end $$;
grant execute on function public.store_route_match(jsonb) to authenticated;

create function public.review_route_match(p_id uuid, p_decision text, p_note text default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare m public.railway_route_matches;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  select * into m from public.railway_route_matches where id = p_id for update;
  if not found then raise exception 'Rute tidak ditemukan' using errcode = 'P0002'; end if;
  if p_decision not in ('approve', 'reject', 'reset') then raise exception 'Keputusan tidak dikenal' using errcode = '22023'; end if;
  if m.stale then raise exception 'Rute sudah usang; jalankan pencocokan ulang sebelum meninjau.'; end if;
  if p_decision = 'approve' then
    if m.path is null then raise exception 'Rute tanpa geometri tidak dapat disetujui.'; end if;
    if m.status = 'needs_review' and char_length(coalesce(trim(p_note), '')) < 5 then
      raise exception 'Menyetujui rute needs_review wajib disertai alasan (min. 5 karakter).';
    end if;
    update public.railway_route_matches set review_status = 'approved', reviewed_by = (select auth.uid()), reviewed_at = now(), review_note = p_note where id = p_id;
  elsif p_decision = 'reject' then
    if char_length(coalesce(trim(p_note), '')) < 5 then raise exception 'Menolak rute wajib disertai alasan (min. 5 karakter).'; end if;
    update public.railway_route_matches set review_status = 'rejected', reviewed_by = (select auth.uid()), reviewed_at = now(), review_note = p_note where id = p_id;
  else
    update public.railway_route_matches set review_status = 'auto', reviewed_by = null, reviewed_at = null, review_note = p_note where id = p_id;
  end if;
  return jsonb_build_object('id', p_id, 'decision', p_decision);
end $$;
grant execute on function public.review_route_match(uuid, text, text) to authenticated;

-- (versi awal; diganti di migrasi 20261219080100 menjadi SECURITY INVOKER tanpa ketergantungan schema private)
create function public.route_match_geometries(p_ids uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(m.id::text, jsonb_build_object(
    'c', (extensions.st_asgeojson(m.path, 6)::jsonb) -> 'coordinates', 'a', m.from_station_id, 'b', m.to_station_id)), '{}'::jsonb)
  from public.railway_route_matches m
  where m.id = any (p_ids[1:100]) and private.route_match_usable(m.status, m.review_status, m.stale);
$$;
revoke all on function public.route_match_geometries(uuid[]) from public;
grant execute on function public.route_match_geometries(uuid[]) to anon, authenticated;

create view public.gapeka_trip_legs with (security_invoker = true) as
select l.trip_id, l.seq, l.from_station_id, l.to_station_id,
       least(l.from_station_id, l.to_station_id) as a, greatest(l.from_station_id, l.to_station_id) as b,
       (l.from_station_id > l.to_station_id) as rev,
       m.id as match_id, m.status as match_status, m.reason as match_reason, m.review_status, m.stale,
       private.route_match_usable(m.status, m.review_status, m.stale) as usable
from (
  select s.trip_id, s.seq, s.station_id as from_station_id, lead(s.station_id) over (partition by s.trip_id order by s.seq) as to_station_id
  from public.gapeka_trip_stops s
) l
left join public.railway_route_matches m
  on m.from_station_id = least(l.from_station_id, l.to_station_id) and m.to_station_id = greatest(l.from_station_id, l.to_station_id)
where l.to_station_id is not null and l.from_station_id <> l.to_station_id;
revoke all on public.gapeka_trip_legs from anon, authenticated;
grant select on public.gapeka_trip_legs to anon, authenticated;

create view public.gapeka_trip_route_status with (security_invoker = true) as
select t.id as trip_id, t.version_id, t.train_number,
       count(*) as legs,
       count(*) filter (where g.usable) as legs_usable,
       count(*) filter (where not coalesce(g.usable, false) and g.match_status = 'needs_review' and g.review_status = 'auto' and not g.stale) as legs_review,
       case
         when count(*) filter (where not coalesce(g.usable, false) and g.match_status = 'needs_review' and g.review_status = 'auto' and not g.stale) > 0 then 'needs_review'
         when count(*) = count(*) filter (where g.usable) then 'matched'
         when count(*) filter (where g.usable) > 0 then 'partially_matched'
         else 'unmatched' end as route_status
from public.gapeka_trips t join public.gapeka_trip_legs g on g.trip_id = t.id
group by t.id;
revoke all on public.gapeka_trip_route_status from anon, authenticated;
grant select on public.gapeka_trip_route_status to anon, authenticated;

create function public.route_mapping_summary(p_version uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare trips jsonb; pairs jsonb; stations jsonb; speed jsonb;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  select coalesce(jsonb_object_agg(route_status, n), '{}') into trips
    from (select route_status, count(*) n from public.gapeka_trip_route_status where version_id = p_version group by 1) q;
  select coalesce(jsonb_object_agg(k, n), '{}') into pairs from (
    select case when m.id is null then 'pending' when m.stale then 'stale'
                when private.route_match_usable(m.status, m.review_status, m.stale) then 'usable'
                else m.status || case when m.review_status = 'rejected' then '_rejected' else '' end end as k, count(*) n
    from (select distinct g.a, g.b from public.gapeka_trip_legs g join public.gapeka_trips t on t.id = g.trip_id where t.version_id = p_version) p
    left join public.railway_route_matches m on m.from_station_id = p.a and m.to_station_id = p.b
    group by 1) q;
  select coalesce(jsonb_agg(row_to_json(q)), '[]') into stations from (
    select s.public_id, s.name, x.reason, count(*) as pairs
    from (
      select m.from_station_id as sid, m.reason from public.railway_route_matches m
        where m.reason in ('NO_COORDS_FROM', 'FROM_NOT_ON_TRACK') and not m.stale
      union all
      select m.to_station_id, m.reason from public.railway_route_matches m
        where m.reason in ('NO_COORDS_TO', 'TO_NOT_ON_TRACK') and not m.stale
    ) x join public.railway_stations s on s.id = x.sid
    group by s.public_id, s.name, x.reason order by count(*) desc limit 200) q;
  select coalesce(jsonb_agg(row_to_json(q)), '[]') into speed from (
    select sa.public_id as from_id, sa.name as from_name, sb.public_id as to_id, sb.name as to_name,
           round((extensions.st_distance(sa.geom::extensions.geography, sb.geom::extensions.geography) / 1000)::numeric, 1) as km,
           count(distinct l.trip_id) as trips,
           round(max((extensions.st_distance(sa.geom::extensions.geography, sb.geom::extensions.geography) / 1000.0) / ((l.t1 - l.t0) / 3600.0))::numeric) as max_kmh
    from (
      select s.trip_id, s.station_id as sid, lead(s.station_id) over w as nid,
             coalesce(s.departure_s, s.arrival_s) as t0, lead(coalesce(s.arrival_s, s.departure_s)) over w as t1
      from public.gapeka_trip_stops s join public.gapeka_trips t on t.id = s.trip_id
      where t.version_id = p_version window w as (partition by s.trip_id order by s.seq)
    ) l
    join public.railway_stations sa on sa.id = l.sid join public.railway_stations sb on sb.id = l.nid
    where l.nid is not null and l.sid <> l.nid and sa.geom is not null and sb.geom is not null and l.t1 > l.t0
      and (extensions.st_distance(sa.geom::extensions.geography, sb.geom::extensions.geography) / 1000.0) / ((l.t1 - l.t0) / 3600.0) > 160
    group by sa.public_id, sa.name, sb.public_id, sb.name, sa.geom, sb.geom order by 6 desc limit 100) q;
  return jsonb_build_object('trips', trips, 'pairs', pairs, 'stationsWithIssues', stations, 'implausibleSpeed', speed);
end $$;
grant execute on function public.route_mapping_summary(uuid) to authenticated;

create or replace function public.gapeka_running_trips(p_now_s integer, p_dow integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with active as (
    select version_id from public.gapeka_active_dataset limit 1
  ),
  windows as (
    select t.id, t.train_number, t.train_name, t.category, t.operating_days,
           min(coalesce(s.departure_s, s.arrival_s)) as start_s,
           max(coalesce(s.arrival_s, s.departure_s)) as end_s
    from public.gapeka_trips t
    join active a on a.version_id = t.version_id
    join public.gapeka_trip_stops s on s.trip_id = t.id
    group by t.id
  ),
  running as (
    select w.*, 0 as base_s from windows w
    where p_now_s between w.start_s and w.end_s and (w.operating_days & (1 << p_dow)) <> 0
    union all
    select w.*, 86400 as base_s from windows w
    where (p_now_s + 86400) between w.start_s and w.end_s and (w.operating_days & (1 << ((p_dow + 6) % 7))) <> 0
  ),
  picked as (select * from running order by train_number limit 1500)
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'trainNumber', r.train_number, 'trainName', r.train_name, 'category', r.category,
    'baseS', r.base_s,
    'stops', (
      select jsonb_agg(jsonb_build_object(
        'seq', s.seq, 'station', st.public_id, 'name', st.name,
        'lng', extensions.st_x(st.geom), 'lat', extensions.st_y(st.geom),
        'arr', s.arrival_s, 'dep', s.departure_s,
        'm', g.match_id, 'rev', g.rev
      ) order by s.seq)
      from public.gapeka_trip_stops s
      join public.railway_stations st on st.id = s.station_id
      left join public.gapeka_trip_legs g on g.trip_id = s.trip_id and g.seq = s.seq and g.usable
      where s.trip_id = r.id
    )
  ) order by r.train_number), '[]'::jsonb)
  from picked r;
$$;
