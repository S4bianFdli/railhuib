-- Daftar celah jalur untuk pasangan stasiun yang belum tersambung (NO_PATH).
-- Celah diukur hingga ±9 km; lebih jauh dari itu tampil tanpa angka. Hanya MENGUKUR jarak terdekat antar dua kelompok jalur yang terputus (klaster ujung-bersentuhan); tidak membuat atau menyambung geometri. Staf saja.
create or replace function public.admin_route_gaps()
returns table (match_id uuid, from_name text, to_name text, cause text, cluster_from integer, cluster_to integer, gap_m integer, gap_lng double precision, gap_lat double precision)
language sql stable security definer set search_path = '' set statement_timeout = '20s' as $$
  with np as materialized (
    select m.id, m.from_station_id, m.to_station_id, m.detail ->> 'cause' as cause
    from public.railway_route_matches m where not m.stale and m.reason = 'NO_PATH' and (select private.is_staff())
  ), cl as materialized (
    select t.id, t.geom, extensions.st_clusterdbscan(t.geom, 0.00002, 1) over () as cid
    from public.railway_tracks t where t.is_routable and t.network = 'conventional_1067' and exists (select 1 from np)
  ), snap as (
    select np.id, np.cause,
      (select c.cid from cl c, public.railway_stations st where st.id = np.from_station_id order by c.geom operator(extensions.<->) st.geom limit 1) as ca,
      (select c.cid from cl c, public.railway_stations st where st.id = np.to_station_id order by c.geom operator(extensions.<->) st.geom limit 1) as cb
    from np
  )
  select s.id, f.name, t.name, s.cause, s.ca, s.cb, g.d::integer, g.lng, g.lat
  from snap s
  join np on np.id = s.id
  join public.railway_stations f on f.id = np.from_station_id
  join public.railway_stations t on t.id = np.to_station_id
  left join lateral (
    select extensions.st_distance(x.ag::extensions.geography, x.bg::extensions.geography) as d,
           extensions.st_x(extensions.st_closestpoint(x.ag, x.bg)) as lng, extensions.st_y(extensions.st_closestpoint(x.ag, x.bg)) as lat
    from (
      select ca.geom as ag, cb.geom as bg
      from (select geom from cl where cid = s.ca and geom operator(extensions.&&) (select extensions.st_expand(extensions.st_extent(c2.geom), 0.08) from cl c2 where c2.cid = s.cb)) ca
      cross join (select geom from cl where cid = s.cb and geom operator(extensions.&&) (select extensions.st_expand(extensions.st_extent(c2.geom), 0.08) from cl c2 where c2.cid = s.ca)) cb
      where s.ca is not null and s.cb is not null and s.ca <> s.cb
      order by extensions.st_distance(ca.geom, cb.geom) limit 1
    ) x
  ) g on true
  order by g.d nulls last, f.name;
$$;
revoke all on function public.admin_route_gaps() from public, anon;
grant execute on function public.admin_route_gaps() to authenticated;
