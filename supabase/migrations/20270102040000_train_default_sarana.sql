-- Sarana standar per KA tanpa sensus: aturan admin (train_loco_rules: nama/nomor KA -> sarana) + foto standar sarana itu di galeri.
-- Dipakai peta untuk KA seperti "Batara Kresna" (rangkaian KRD tetap). Fungsi baru, hanya membaca; tanpa DROP.
create or replace function public.train_default_sarana()
returns table (train_number text, sarana_kind text, sarana_class text, photo_path text, photo_credit text)
language sql stable security invoker set search_path = '' as $$
  select distinct on (t.train_number) t.train_number, coalesce(ph.sarana_kind, 'other'), r.sarana_class, ph.storage_path, ph.photographer_name
  from public.gapeka_trips t
  join public.gapeka_active_dataset a on a.version_id = t.version_id
  join public.train_loco_rules r on r.active
    and ((r.match_type = 'number' and lower(r.match_value) = lower(t.train_number))
      or (r.match_type = 'name' and t.train_name is not null and lower(r.match_value) = lower(t.train_name)))
  left join lateral (
    select g.storage_path, g.photographer_name, g.sarana_kind
    from public.gallery_photos g
    where g.status = 'published' and lower(g.sarana_class) = lower(r.sarana_class)
      and (g.unit_number is null or g.unit_number = '') and g.livery_id is null and g.livery_text is null
    order by g.created_at desc limit 1
  ) ph on true
  order by t.train_number, (r.match_type = 'number') desc, r.created_at desc;
$$;
grant execute on function public.train_default_sarana() to anon, authenticated;
