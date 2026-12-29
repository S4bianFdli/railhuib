-- Ikon peta per UNIT: foto unit > foto standar seri (hanya bila unit tidak berlivery khusus) > ikon kereta biasa.
-- Fungsi baru (tanpa DROP); mengembalikan kredit fotografer untuk ditampilkan di kartu kereta.
create or replace function public.train_sighting_summary_v2()
returns table(train_number text, sarana_kind text, sarana_class text, unit_number text, livery_text text,
              photo_path text, photo_credit text, photo_scope text, agree bigint, disagree bigint)
language sql stable security definer set search_path = '' as $$
  select distinct on (x.train_number) x.train_number, x.sarana_kind, x.sarana_class, x.unit_number, x.livery,
         ph.storage_path, ph.photographer_name, ph.scope, x.agree, x.disagree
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
    select p.storage_path, p.photographer_name, p.scope from (
      select g.storage_path, g.photographer_name, g.created_at, 1 as pri, 'unit' as scope
        from public.gallery_photos g
        where g.status = 'published' and g.unit_number is not null and g.unit_number <> ''
          and private.norm_number(g.unit_number) = private.norm_number(x.unit_number)
      union all
      select g.storage_path, g.photographer_name, g.created_at, 2, 'series'
        from public.gallery_photos g
        where g.status = 'published' and x.livery is null and x.sarana_class is not null
          and (g.unit_number is null or g.unit_number = '') and g.livery_text is null and g.livery_id is null
          and lower(g.sarana_class) = lower(x.sarana_class)
    ) p order by p.pri, p.created_at desc limit 1
  ) ph on true
  where x.agree >= x.disagree
  order by x.train_number, x.observed_on desc, x.created_at desc;
$$;
revoke all on function public.train_sighting_summary_v2() from public;
grant execute on function public.train_sighting_summary_v2() to anon, authenticated;

-- Jadwal per nomor KA (GAPEKA aktif): semua perhentian/lewat, per perjalanan.
create or replace function public.train_schedule(p_number text)
returns table (trip_id uuid, train_number text, train_name text, category text, operating_days smallint,
               valid_from date, valid_until date, seq integer, station_public_id text, station_name text, station_code text,
               arrival_s integer, departure_s integer, is_pass boolean)
language sql stable security invoker set search_path = '' as $$
  with act as (select version_id from public.gapeka_active_dataset limit 1)
  select t.id, t.train_number, t.train_name, t.category, t.operating_days, t.valid_from, t.valid_until,
         s.seq, st.public_id, st.name, st.code, s.arrival_s, s.departure_s,
         ((s.arrival_s is null or s.departure_s is null or s.arrival_s = s.departure_s)
           and s.seq > (select min(x.seq) from public.gapeka_trip_stops x where x.trip_id = t.id)
           and s.seq < (select max(x.seq) from public.gapeka_trip_stops x where x.trip_id = t.id))
  from public.gapeka_trips t join act on act.version_id = t.version_id
  join public.gapeka_trip_stops s on s.trip_id = t.id
  join public.railway_stations st on st.id = s.station_id
  where t.train_number = p_number
  order by t.id, s.seq
  limit 600;
$$;
grant execute on function public.train_schedule(text) to anon, authenticated;
