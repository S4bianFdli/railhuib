-- KLB komunitas yang TERBIT -> jendela simulasi peta, format sama dengan gapeka_running_trips (v2).
-- Hanya fungsi baru (read-only). Posisi tetap dihitung dari jadwal & geometri rute TERSIMPAN yang sudah divalidasi;
-- KLB dengan stasiun yang belum dikenali tidak diikutkan (tidak ada tebakan, tidak ada garis pengganti).
create or replace function public.klb_trips_window(p_now_s integer, p_date date, p_ahead_s integer default 0, p_back_s integer default 0)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with d as (
    select k.id, k.train_number, k.parsed,
           case when k.run_date = p_date then 0 else 86400 end as base_s
    from public.klb_drafts k
    where k.status = 'published' and k.run_date in (p_date, p_date - 1)
      and jsonb_typeof(k.parsed->'stops') = 'array' and jsonb_typeof(k.parsed->'resolved') = 'array'
      and jsonb_array_length(k.parsed->'stops') = jsonb_array_length(k.parsed->'resolved')
      and not exists (select 1 from jsonb_array_elements(k.parsed->'resolved') r where coalesce(r->>'stationId','') = '')
  ),
  raw as (
    select d.id, d.train_number, d.parsed, d.base_s, (e.ord - 1)::int as seq,
           (d.parsed->'resolved'->((e.ord - 1)::int)->>'stationId')::uuid as station_id,
           case when e.s->>'arrive' is null then null
                else split_part(e.s->>'arrive', ':', 1)::int * 3600 + split_part(e.s->>'arrive', ':', 2)::int * 60 + coalesce((e.s->>'dayOffset')::int, 0) * 86400 end as arrival_s,
           case when e.s->>'depart' is null then null
                else split_part(e.s->>'depart', ':', 1)::int * 3600 + split_part(e.s->>'depart', ':', 2)::int * 60 + coalesce((e.s->>'dayOffset')::int, 0) * 86400 end as departure_s
    from d, jsonb_array_elements(d.parsed->'stops') with ordinality as e(s, ord)
  ),
  win as (
    select id, min(coalesce(departure_s, arrival_s)) as start_s, max(coalesce(arrival_s, departure_s)) as end_s from raw group by id
  ),
  picked as (
    select d.*, w.start_s, w.end_s from d join win w on w.id = d.id
    where (p_now_s + d.base_s + greatest(p_ahead_s, 0)) >= w.start_s and (p_now_s + d.base_s - greatest(p_back_s, 0)) <= w.end_s
    order by w.start_s limit 200
  ),
  sl as (
    select r.id, r.seq, r.station_id, r.arrival_s, r.departure_s,
           lead(r.station_id) over (partition by r.id order by r.seq) as nx
    from raw r where r.id in (select id from picked)
  ),
  leg as (
    select sl.id, sl.seq, sl.station_id, sl.arrival_s, sl.departure_s, m.id as match_id, (sl.station_id > sl.nx) as rev
    from sl left join public.railway_route_matches m
      on sl.nx is not null and sl.nx <> sl.station_id
     and m.from_station_id = least(sl.station_id, sl.nx) and m.to_station_id = greatest(sl.station_id, sl.nx)
     and not m.stale
     and ((m.status = 'matched' and m.review_status <> 'rejected') or (m.status = 'needs_review' and m.review_status = 'approved'))
  ),
  sidx as (select station_id, (row_number() over (order by station_id) - 1)::int as i from (select distinct station_id from leg) x),
  lidx as (select match_id, (row_number() over (order by match_id) - 1)::int as i from (select distinct match_id from leg where match_id is not null) x),
  tstops as (
    select l.id, jsonb_agg(jsonb_build_array(sx.i, l.arrival_s, l.departure_s, lx.i, case when l.rev and l.match_id is not null then 1 else 0 end) order by l.seq) as s
    from leg l join sidx sx on sx.station_id = l.station_id left join lidx lx on lx.match_id = l.match_id group by l.id
  )
  select jsonb_build_object(
    'v', 2, 'total', (select count(*) from picked), 'truncated', false,
    'st', coalesce((select jsonb_agg(jsonb_build_array(s.public_id, s.name, extensions.st_x(s.geom), extensions.st_y(s.geom)) order by x.i)
                    from sidx x join public.railway_stations s on s.id = x.station_id), '[]'::jsonb),
    'legs', coalesce((select jsonb_agg(match_id order by i) from lidx), '[]'::jsonb),
    'trips', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'n', 'KP/' || p.train_number,
                         'nm', coalesce(nullif(p.parsed->>'title', ''), 'KLB') || ' (info komunitas)', 'c', 'KLB', 'b', p.base_s, 's', ts.s) order by p.start_s)
                       from picked p join tstops ts on ts.id = p.id), '[]'::jsonb)
  );
$$;
revoke all on function public.klb_trips_window(integer, date, integer, integer) from public;
grant execute on function public.klb_trips_window(integer, date, integer, integer) to anon, authenticated;
