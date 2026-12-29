-- 1) Perjalanan aktif kini menghormati masa berlaku (valid_from/valid_until) menurut tanggal WIB. Tanda tangan fungsi tidak berubah.
create or replace function public.gapeka_running_trips(p_now_s integer, p_dow integer)
returns jsonb language sql stable set search_path = '' as $$
  with active as (
    select version_id from public.gapeka_active_dataset limit 1
  ),
  today as (select (now() at time zone 'Asia/Jakarta')::date as d),
  windows as (
    select t.id, t.train_number, t.train_name, t.category, t.operating_days, t.valid_from, t.valid_until,
           min(coalesce(s.departure_s, s.arrival_s)) as start_s,
           max(coalesce(s.arrival_s, s.departure_s)) as end_s
    from public.gapeka_trips t
    join active a on a.version_id = t.version_id
    join public.gapeka_trip_stops s on s.trip_id = t.id
    group by t.id
  ),
  running as (
    select w.*, 0 as base_s from windows w, today td
    where p_now_s between w.start_s and w.end_s and (w.operating_days & (1 << p_dow)) <> 0
      and (w.valid_from is null or td.d >= w.valid_from) and (w.valid_until is null or td.d <= w.valid_until)
    union all
    select w.*, 86400 as base_s from windows w, today td
    where (p_now_s + 86400) between w.start_s and w.end_s and (w.operating_days & (1 << ((p_dow + 6) % 7))) <> 0
      and (w.valid_from is null or td.d - 1 >= w.valid_from) and (w.valid_until is null or td.d - 1 <= w.valid_until)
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
  ),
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
    'trips', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'n', p.train_number, 'nm', p.train_name, 'c', p.category, 'b', p.base_s, 's', ts.s)
                                       order by p.start_s, p.train_number)
                       from picked p join tstops ts on ts.trip_id = p.id), '[]'::jsonb)
  );
$$;

-- 2) Jadwal per stasiun (dataset GAPEKA aktif). Publik.
create function public.station_schedule(p_station text)
returns table (train_number text, train_name text, category text, arrival_s integer, departure_s integer, is_pass boolean,
               origin text, destination text, operating_days smallint, valid_from date, valid_until date)
language sql stable security invoker set search_path = '' as $$
  with st as (select id from public.railway_stations where public_id = p_station),
  act as (select version_id from public.gapeka_active_dataset limit 1)
  select t.train_number, t.train_name, t.category, s.arrival_s, s.departure_s,
         (s.arrival_s is null or s.departure_s is null or s.arrival_s = s.departure_s) and s.seq > 1
           and s.seq < (select max(x.seq) from public.gapeka_trip_stops x where x.trip_id = t.id) as is_pass,
         (select n.name from public.gapeka_trip_stops x join public.railway_stations n on n.id = x.station_id where x.trip_id = t.id order by x.seq asc limit 1),
         (select n.name from public.gapeka_trip_stops x join public.railway_stations n on n.id = x.station_id where x.trip_id = t.id order by x.seq desc limit 1),
         t.operating_days, t.valid_from, t.valid_until
  from st join public.gapeka_trip_stops s on s.station_id = st.id
  join public.gapeka_trips t on t.id = s.trip_id join act on act.version_id = t.version_id
  order by coalesce(s.departure_s, s.arrival_s), t.train_number
  limit 1500;
$$;
grant execute on function public.station_schedule(text) to anon, authenticated;

-- 3) Sensus: tanggal default menurut WIB; hapus sensus (dan suaranya) setelah KA tiba di tujuan.
alter table public.train_sightings alter column observed_on set default ((now() at time zone 'Asia/Jakarta')::date);

create function public.purge_finished_sightings()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with ends as (
    select t.train_number, max(coalesce(s.arrival_s, s.departure_s)) as end_s
    from public.gapeka_trips t
    join public.gapeka_active_dataset a on a.version_id = t.version_id
    join public.gapeka_trip_stops s on s.trip_id = t.id
    group by t.train_number
  ), gone as (
    select x.id from public.train_sightings x left join ends e on e.train_number = x.train_number
    where (e.end_s is not null and now() > ((x.observed_on::timestamp + make_interval(secs => e.end_s)) at time zone 'Asia/Jakarta'))
       or (e.end_s is null and now() > ((x.observed_on::timestamp + interval '2 days') at time zone 'Asia/Jakarta'))
  )
  delete from public.train_sightings where id in (select id from gone);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.purge_finished_sightings() from public, anon, authenticated;

-- 4) Ringkasan ikon peta: livery otomatis dari daftar lokomotif; foto galeri seri/livery bila ada.
drop function public.train_sighting_summary();
create function public.train_sighting_summary()
returns table (train_number text, sarana_kind text, sarana_class text, unit_number text, livery_text text, photo_path text, agree bigint, disagree bigint)
language sql stable security definer set search_path = '' as $$
  select distinct on (x.train_number) x.train_number, x.sarana_kind, x.sarana_class, x.unit_number, x.livery, ph.storage_path, x.agree, x.disagree
  from (
    select s.train_number, s.sarana_kind, s.sarana_class, s.unit_number, s.observed_on, s.created_at,
      (select lv.name from public.locomotives lo join public.liveries lv on lv.id = lo.livery_id
        where lo.number_normalized = private.norm_number(s.unit_number) and lo.archived_at is null and lv.archived_at is null limit 1) as livery,
      count(v.*) filter (where v.vote = 1) agree, count(v.*) filter (where v.vote = -1) disagree
    from public.train_sightings s left join public.sighting_votes v on v.sighting_id = s.id
    where s.status = 'active'
    group by s.id
  ) x
  left join lateral (
    select g.storage_path from public.gallery_photos g
    where g.status = 'published' and x.sarana_class is not null and lower(g.sarana_class) = lower(x.sarana_class)
      and ((x.livery is null and g.livery_text is null) or lower(g.livery_text) = lower(x.livery))
    order by g.created_at desc limit 1
  ) ph on true
  where x.agree >= x.disagree
  order by x.train_number, x.observed_on desc, x.created_at desc;
$$;
revoke all on function public.train_sighting_summary() from public;
grant execute on function public.train_sighting_summary() to anon, authenticated;

-- livery tidak lagi diinput pengguna pada sensus
revoke insert (livery_text) on public.train_sightings from authenticated;

-- daftar penampakan di kartu kereta: livery juga dari daftar lokomotif
create or replace function public.train_sightings_for(p_train_number text, p_limit integer default 10)
returns table (id uuid, observed_on date, sarana_kind text, unit_number text, sarana_class text, depot text, livery_text text, note text,
               created_at timestamptz, agree bigint, disagree bigint, my_vote smallint, mine boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.observed_on, s.sarana_kind, s.unit_number, s.sarana_class, s.depot,
    (select lv.name from public.locomotives lo join public.liveries lv on lv.id = lo.livery_id
      where lo.number_normalized = private.norm_number(s.unit_number) and lo.archived_at is null and lv.archived_at is null limit 1),
    s.note, s.created_at,
    count(v.*) filter (where v.vote = 1), count(v.*) filter (where v.vote = -1),
    (select vv.vote from public.sighting_votes vv where vv.sighting_id = s.id and vv.user_id = (select auth.uid())),
    s.submitted_by = (select auth.uid())
  from public.train_sightings s left join public.sighting_votes v on v.sighting_id = s.id
  where s.train_number = p_train_number and s.status = 'active'
  group by s.id
  order by s.observed_on desc, s.created_at desc
  limit least(greatest(p_limit, 1), 50);
$$;

-- pembersihan otomatis tiap 5 menit (pg_cron)
select cron.schedule('purge-finished-sightings', '*/5 * * * *', 'select public.purge_finished_sightings()');
