-- Ikon peta lokomotif, 4 langkah:
-- 1) baca sensus aktif;  2) cek apakah nomor lokomotif terdaftar admin sebagai berlivery khusus (tabel locomotives.livery_id);
-- 3) bila ya: foto unit, lalu foto seri itu dengan livery tersebut;  4) bila tidak: foto unit, lalu foto seri berlivery biasa (standar).
-- Tidak ada foto yang cocok -> tanpa foto (ikon kereta biasa); tidak pernah memakai foto livery lain. CREATE OR REPLACE, tanpa DROP, kolom keluaran tetap.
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
    select p.storage_path, p.photographer_name, p.scope from (
      select g.storage_path, g.photographer_name, g.created_at, 1 as pri, 'unit' as scope
        from public.gallery_photos g
        where g.status = 'published' and g.unit_number is not null and g.unit_number <> ''
          and private.norm_number(g.unit_number) = private.norm_number(x.unit_number)
      union all
      select g.storage_path, g.photographer_name, g.created_at, 2, 'livery'
        from public.gallery_photos g
        where g.status = 'published' and x.livery_id is not null and g.livery_id = x.livery_id
          and (g.unit_number is null or g.unit_number = '') and x.series is not null and lower(g.sarana_class) = lower(x.series)
      union all
      select g.storage_path, g.photographer_name, g.created_at, 3, 'standard'
        from public.gallery_photos g
        where g.status = 'published' and x.livery_id is null and x.series is not null
          and (g.unit_number is null or g.unit_number = '') and g.livery_text is null and g.livery_id is null
          and lower(g.sarana_class) = lower(x.series)
    ) p order by p.pri, p.created_at desc limit 1
  ) ph on true
  where x.agree >= x.disagree
  order by x.train_number, x.observed_on desc, x.created_at desc;
$$;
revoke all on function public.train_sighting_summary_v2() from public;
grant execute on function public.train_sighting_summary_v2() to anon, authenticated;
