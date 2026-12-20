-- Fase 6a: perjalanan GAPEKA yang sedang berjalan pada waktu layanan tertentu (hanya dataset AKTIF).
-- Dasar Schedule-Based Simulation: ini JADWAL, bukan posisi GPS.
-- p_now_s: detik sejak 00:00 hari ini (waktu setempat, 0..86399); p_dow: 0=Senin … 6=Minggu.
-- Mengembalikan juga perjalanan hari layanan KEMARIN yang melewati tengah malam (base_s = 86400).
create function public.gapeka_running_trips(p_now_s integer, p_dow integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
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
    where p_now_s between w.start_s and w.end_s
      and (w.operating_days & (1 << p_dow)) <> 0
    union all
    select w.*, 86400 as base_s from windows w
    where (p_now_s + 86400) between w.start_s and w.end_s
      and (w.operating_days & (1 << ((p_dow + 6) % 7))) <> 0
  ),
  picked as (select * from running order by train_number limit 1500)
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'trainNumber', r.train_number, 'trainName', r.train_name, 'category', r.category,
    'baseS', r.base_s,
    'stops', (
      select jsonb_agg(jsonb_build_object(
        'seq', s.seq, 'station', st.public_id, 'name', st.name,
        'lng', extensions.st_x(st.geom), 'lat', extensions.st_y(st.geom),
        'arr', s.arrival_s, 'dep', s.departure_s
      ) order by s.seq)
      from public.gapeka_trip_stops s
      join public.railway_stations st on st.id = s.station_id
      where s.trip_id = r.id
    )
  ) order by r.train_number), '[]'::jsonb)
  from picked r;
$$;
revoke all on function public.gapeka_running_trips(integer, integer) from public;
grant execute on function public.gapeka_running_trips(integer, integer) to anon, authenticated;
