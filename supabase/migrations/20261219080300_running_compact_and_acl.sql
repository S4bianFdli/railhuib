-- P2: RPC khusus admin tidak boleh dapat dieksekusi anon (defense-in-depth; pemeriksaan is_admin() tetap ada).
revoke execute on function public.store_route_match(jsonb) from public, anon;
revoke execute on function public.review_route_match(uuid, text, text) from public, anon;
revoke execute on function public.route_match_detail(uuid) from public, anon;
revoke execute on function public.route_mapping_summary(uuid) from public, anon;
revoke execute on function public.route_pairs_pending(uuid, integer) from public, anon;
revoke execute on function public.tracks_in_bbox(double precision, double precision, double precision, double precision, integer) from public, anon;

-- P1: payload gapeka_running_trips diringkas (v2). Stasiun dan ruas dikirim SEKALI di tabel `st` dan `legs`;
-- tiap perhentian hanya [indeks_stasiun, datang, berangkat, indeks_ruas|null, balik(0/1)].
-- Batas 3000 KA tidak lagi diam-diam: `total` = jumlah KA berjalan, `truncated` = true bila ada yang terpotong
-- (urut berdasarkan waktu mulai lalu nomor KA). Ruas dicari hanya untuk KA terpilih (bukan seluruh tabel perhentian).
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
  picked as (select * from running order by start_s, train_number limit 3000),
  sl as (
    select s.trip_id, s.seq, s.station_id, s.arrival_s, s.departure_s,
           lead(s.station_id) over (partition by s.trip_id order by s.seq) as nx
    from public.gapeka_trip_stops s
    where s.trip_id in (select id from picked)
  ),
  leg as (
    select sl.trip_id, sl.seq, sl.station_id, sl.arrival_s, sl.departure_s,
           m.id as match_id, (sl.station_id > sl.nx) as rev
    from sl
    left join public.railway_route_matches m
      on sl.nx is not null and sl.nx <> sl.station_id
     and m.from_station_id = least(sl.station_id, sl.nx) and m.to_station_id = greatest(sl.station_id, sl.nx)
     and not m.stale
     and ((m.status = 'matched' and m.review_status <> 'rejected') or (m.status = 'needs_review' and m.review_status = 'approved'))
  ),
  sidx as (
    select station_id, (row_number() over (order by station_id) - 1)::int as i from (select distinct station_id from leg) d
  ),
  lidx as (
    select match_id, (row_number() over (order by match_id) - 1)::int as i from (select distinct match_id from leg where match_id is not null) d
  )
  select jsonb_build_object(
    'v', 2,
    'total', (select count(*) from running),
    'truncated', (select count(*) from running) > (select count(*) from picked),
    'st', coalesce((select jsonb_agg(jsonb_build_array(st.public_id, st.name, extensions.st_x(st.geom), extensions.st_y(st.geom)) order by x.i)
                    from sidx x join public.railway_stations st on st.id = x.station_id), '[]'::jsonb),
    'legs', coalesce((select jsonb_agg(match_id order by i) from lidx), '[]'::jsonb),
    'trips', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'n', p.train_number, 'nm', p.train_name, 'c', p.category, 'b', p.base_s,
        's', (select jsonb_agg(jsonb_build_array(sx.i, l.arrival_s, l.departure_s, lx.i, case when l.rev and l.match_id is not null then 1 else 0 end) order by l.seq)
              from leg l join sidx sx on sx.station_id = l.station_id left join lidx lx on lx.match_id = l.match_id
              where l.trip_id = p.id)
      ) order by p.start_s, p.train_number) from picked p), '[]'::jsonb)
  );
$$;
