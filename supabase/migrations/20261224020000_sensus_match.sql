-- Phase 7.3: pencocokan kandidat duplikat (baca-saja, aditif). Tidak menggabungkan apa pun.
-- SECURITY INVOKER: RLS pemanggil tetap berlaku (entitas publik; pengajuan hanya milik sendiri/diterima/admin).
create function public.sensus_match(p_module public.sensus_module, p_key text, p_limit int default 10)
returns table (entity_type text, entity_id uuid, public_id text, label text, score numeric, method text, reasons text[], status text)
language sql stable security invoker set search_path = '' as $$
  with k as (
    select private.norm_number(p_key) as nk, lower(btrim(p_key)) as lk
    where p_key is not null and char_length(btrim(p_key)) >= 2
  ),
  cand as (
    -- lokomotif
    select 'locomotive'::text et, l.id eid, l.public_id pid, l.loco_number lab,
           case when l.number_normalized = k.nk then 1.0 else extensions.similarity(l.number_normalized, k.nk)::numeric end sc,
           case when l.number_normalized = k.nk then 'exact_number' else 'trgm' end m,
           case when l.number_normalized = k.nk then 'nomor sama persis' else 'nomor mirip' end rs,
           l.verification_status::text st
    from public.locomotives l, k
    where p_module = 'locomotive' and l.archived_at is null and (l.number_normalized = k.nk or l.number_normalized operator(extensions.%) k.nk)
    union all
    -- sarana (kategori mengikuti modul)
    select 'rolling_stock', r.id, r.public_id, r.unit_number,
           case when r.number_normalized = k.nk then 1.0 else extensions.similarity(r.number_normalized, k.nk)::numeric end,
           case when r.number_normalized = k.nk then 'exact_number' else 'trgm' end,
           case when r.number_normalized = k.nk then 'nomor sama persis' else 'nomor mirip' end,
           r.verification_status::text
    from public.rolling_stock_units r, k
    where p_module in ('passenger','dining','generator','baggage','freight','inspection_special') and r.archived_at is null
      and r.category::text = any (case p_module::text when 'inspection_special' then array['inspection','special'] else array[p_module::text] end)
      and (r.number_normalized = k.nk or r.number_normalized operator(extensions.%) k.nk)
    union all
    -- livery (nama)
    select 'livery', v.id, v.public_id, v.name,
           case when lower(btrim(v.name)) = k.lk then 1.0 else extensions.similarity(lower(v.name), k.lk)::numeric end,
           case when lower(btrim(v.name)) = k.lk then 'exact_number' else 'trgm' end,
           case when lower(btrim(v.name)) = k.lk then 'nama sama persis' else 'nama mirip' end,
           v.verification_status::text
    from public.liveries v, k
    where p_module = 'livery' and v.archived_at is null and (lower(btrim(v.name)) = k.lk or lower(v.name) operator(extensions.%) k.lk)
    union all
    -- formasi (nama)
    select 'formation', f.id, f.public_id, f.name,
           case when lower(btrim(f.name)) = k.lk then 1.0 else extensions.similarity(lower(f.name), k.lk)::numeric end,
           case when lower(btrim(f.name)) = k.lk then 'exact_number' else 'trgm' end,
           case when lower(btrim(f.name)) = k.lk then 'nama sama persis' else 'nama mirip' end,
           f.verification_status::text
    from public.train_formations f, k
    where p_module = 'formation' and f.archived_at is null and (lower(btrim(f.name)) = k.lk or lower(f.name) operator(extensions.%) k.lk)
    union all
    -- alias nomor lama (lokomotif/sarana)
    select a.entity_type, a.entity_id, coalesce(l2.public_id, r2.public_id), a.alias_number, 0.95, 'exact_number',
           'cocok dengan nomor lama (alias)', coalesce(l2.verification_status, r2.verification_status)::text
    from public.entity_aliases a
    left join public.locomotives l2 on a.entity_type = 'locomotive' and l2.id = a.entity_id
    left join public.rolling_stock_units r2 on a.entity_type = 'rolling_stock' and r2.id = a.entity_id, k
    where a.number_normalized = k.nk and p_module in ('locomotive','passenger','dining','generator','baggage','freight','inspection_special')
      and (case when p_module = 'locomotive' then a.entity_type = 'locomotive' else a.entity_type = 'rolling_stock' end)
  )
  select et, eid, pid, lab, round(max(sc), 3), (array_agg(m order by sc desc))[1], array[(array_agg(rs order by sc desc))[1]], (array_agg(st order by sc desc))[1]
  from cand where pid is not null
  group by et, eid, pid, lab
  order by max(sc) desc, pid
  limit greatest(1, least(coalesce(p_limit, 10), 25));
$$;
revoke all on function public.sensus_match(public.sensus_module, text, int) from public, anon;
grant execute on function public.sensus_match(public.sensus_module, text, int) to authenticated;
