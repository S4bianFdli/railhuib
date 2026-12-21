-- 6c: fungsi BARU berjendela waktu (gapeka_trips_window); gapeka_running_trips lama dibiarkan (tanpa drop) agar tidak ada perubahan destruktif. p_ahead_s (maks 6 jam) / p_back_s (maks 1 jam) memperluas jendela dari instan menjadi rentang,
-- sehingga klien dapat menjalankan simulasi dipercepat tanpa meminta ulang tiap detik. Menyertakan 'r' (wilayah). base_s: +86400 (hari layanan kemarin), 0, -86400 (besok).
create function public.gapeka_trips_window(p_now_s integer, p_dow integer, p_ahead_s integer default 0, p_back_s integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with active as (
    select version_id from public.gapeka_active_dataset limit 1
  ),
  windows as (
    select t.id, t.train_number, t.train_name, t.category, t.region, t.operating_days,
           min(coalesce(s.departure_s, s.arrival_s)) as start_s,
           max(coalesce(s.arrival_s, s.departure_s)) as end_s
    from public.gapeka_trips t
    join active a on a.version_id = t.version_id
    join public.gapeka_trip_stops s on s.trip_id = t.id
    group by t.id
  ),
  running as (
    select w.*, 86400 as base_s from windows w
    where (p_now_s + 86400 + least(greatest(p_ahead_s, 0), 21600)) >= w.start_s and (p_now_s + 86400 - least(greatest(p_back_s, 0), 3600)) <= w.end_s
      and (w.operating_days & (1 << ((p_dow + 6) % 7))) <> 0
    union all
    select w.*, 0 as base_s from windows w
    where (p_now_s + least(greatest(p_ahead_s, 0), 21600)) >= w.start_s and (p_now_s - least(greatest(p_back_s, 0), 3600)) <= w.end_s
      and (w.operating_days & (1 << p_dow)) <> 0
    union all
    select w.*, -86400 as base_s from windows w
    where (p_now_s - 86400 + least(greatest(p_ahead_s, 0), 21600)) >= w.start_s and (p_now_s - 86400 - least(greatest(p_back_s, 0), 3600)) <= w.end_s
      and (w.operating_days & (1 << ((p_dow + 1) % 7))) <> 0
  ),
  picked as (select * from running order by start_s + base_s, train_number limit 3000),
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
  ,
  tstops as (
    select l.trip_id,
           jsonb_agg(jsonb_build_array(sx.i, l.arrival_s, l.departure_s, lx.i, case when l.rev and l.match_id is not null then 1 else 0 end) order by l.seq) as s
    from leg l join sidx sx on sx.station_id = l.station_id left join lidx lx on lx.match_id = l.match_id
    group by l.trip_id
  ),
  cnt as (select (select count(*) from running) as total, (select count(*) from picked) as shown)
  select jsonb_build_object(
    'v', 2,
    'total', (select total from cnt),
    'truncated', (select total > shown from cnt),
    'st', coalesce((select jsonb_agg(jsonb_build_array(st.public_id, st.name, extensions.st_x(st.geom), extensions.st_y(st.geom)) order by x.i)
                    from sidx x join public.railway_stations st on st.id = x.station_id), '[]'::jsonb),
    'legs', coalesce((select jsonb_agg(match_id order by i) from lidx), '[]'::jsonb),
    'trips', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'n', p.train_number, 'nm', p.train_name, 'c', p.category, 'r', p.region, 'b', p.base_s, 's', ts.s)
                                       order by p.start_s, p.train_number)
                       from picked p join tstops ts on ts.trip_id = p.id), '[]'::jsonb)
  );
$$;
