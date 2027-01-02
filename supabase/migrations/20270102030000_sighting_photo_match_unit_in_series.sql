-- Perbaikan foto ikon tidak muncul: pengunggah sering mengisi kolom "seri" dengan NOMOR LENGKAP (mis. "CC 201 83 34"),
-- sehingga foto tidak cocok dengan unit maupun seri. Pencocokan kini menormalkan: sarana_class lokomotif berbentuk nomor lengkap
-- diperlakukan sebagai foto unit tersebut (dan serinya diturunkan). CREATE OR REPLACE, tanpa DROP, kolom keluaran tetap.
create or replace function public.train_sighting_summary_v2()
returns table(train_number text, sarana_kind text, sarana_class text, unit_number text, livery_text text,
              photo_path text, photo_credit text, photo_scope text, agree bigint, disagree bigint)
language sql stable security definer set search_path = '' as $$
  select distinct on (x.train_number) x.train_number, x.sarana_kind, x.series, x.unit_number, x.livery,
         ph.storage_path, ph.photographer_name, ph.scope, x.agree, x.disagree
  from (
    select s.train_number, s.sarana_kind, s.unit_number, s.observed_on, s.created_at,
      coalesce(nullif(btrim(s.sarana_class), ''), nullif(regexp_replace(btrim(s.unit_number), '^([A-Za-z]+)\s*(\d{3}).*$', '\1 \2'), btrim(s.unit_number))) as series,
      lo.livery_id as livery_id, lv.name as livery,
      count(v.*) filter (where v.vote = 1) agree, count(v.*) filter (where v.vote = -1) disagree
    from public.train_sightings s
    left join public.sighting_votes v on v.sighting_id = s.id
    left join public.locomotives lo on lo.number_normalized = private.norm_number(s.unit_number) and lo.archived_at is null and lo.livery_id is not null
    left join public.liveries lv on lv.id = lo.livery_id and lv.archived_at is null
    where s.status = 'active'
    group by s.id, lo.livery_id, lv.name
  ) x
  left join lateral (
    select pg.storage_path, pg.photographer_name, p.scope
    from (
      select g0.storage_path, g0.photographer_name, g0.created_at, g0.livery_id, g0.livery_text,
        coalesce(nullif(btrim(g0.unit_number), ''), case when g0.sarana_kind = 'locomotive' and g0.sarana_class ~ '^[A-Za-z]+\s*\d{3}\s+\d' then g0.sarana_class end) as unit_key,
        case when g0.sarana_kind = 'locomotive' and g0.sarana_class ~ '^[A-Za-z]+\s*\d{3}\s+\d'
             then regexp_replace(g0.sarana_class, '^([A-Za-z]+)\s*(\d{3}).*$', '\1 \2') else g0.sarana_class end as series_key
      from public.gallery_photos g0 where g0.status = 'published'
    ) pg
    cross join lateral (
      select 1 as pri, 'unit'::text as scope where pg.unit_key is not null and private.norm_number(pg.unit_key) = private.norm_number(x.unit_number)
      union all
      select 2, 'livery' where x.livery_id is not null and pg.livery_id = x.livery_id and pg.unit_key is null and x.series is not null and lower(pg.series_key) = lower(x.series)
      union all
      select 3, 'standard' where x.livery_id is null and x.series is not null and pg.unit_key is null and pg.livery_text is null and pg.livery_id is null and lower(pg.series_key) = lower(x.series)
    ) p
    order by p.pri, pg.created_at desc limit 1
  ) ph on true
  where x.agree >= x.disagree
  order by x.train_number, x.observed_on desc, x.created_at desc;
$$;
revoke all on function public.train_sighting_summary_v2() from public;
grant execute on function public.train_sighting_summary_v2() to anon, authenticated;
