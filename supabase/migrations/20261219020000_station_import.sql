-- RailHub — Phase 3b: impor stasiun (preview + commit), penanda batch.
-- Hanya baris berstatus 'new' yang disisipkan. Baris yang sudah ada / konflik kode /
-- kemungkinan duplikat TIDAK disentuh dan dilaporkan untuk ditinjau admin.

alter table public.railway_stations
  add column import_batch_id uuid references public.geographic_import_batches (id) on delete set null;
create index railway_stations_import_batch_idx on public.railway_stations (import_batch_id);

-- Klasifikasi baris impor terhadap data yang sudah ada.
create function private.classify_station_rows(p_rows jsonb)
returns table (
  idx int, r_name text, r_alt_names text[], r_code text, r_lat float8, r_lng float8,
  r_osm_type text, r_osm_id bigint, r_source_reference text,
  status text, matched_public_id text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with r as (
    select
      (t.x ->> 'idx')::int as idx,
      btrim(t.x ->> 'name') as name,
      coalesce(array(select jsonb_array_elements_text(coalesce(t.x -> 'alt_names', '[]'::jsonb))), '{}') as alt_names,
      nullif(t.x ->> 'code', '') as code,
      (t.x ->> 'lat')::float8 as lat,
      (t.x ->> 'lng')::float8 as lng,
      nullif(t.x ->> 'osm_type', '') as osm_type,
      nullif(t.x ->> 'osm_id', '')::bigint as osm_id,
      nullif(t.x ->> 'source_reference', '') as source_reference
    from jsonb_array_elements(p_rows) as t(x)
  ), q as (
    select
      r.*,
      regexp_replace(lower(r.name), '^(stasiun|halte)\s+', '') as nn,
      extensions.st_setsrid(extensions.st_makepoint(r.lng, r.lat), 4326)::extensions.geography as pt
    from r
  )
  select
    q.idx, q.name, q.alt_names, q.code, q.lat, q.lng, q.osm_type, q.osm_id, q.source_reference,
    case
      when m_osm.public_id is not null then 'exists_osm'
      when m_code.public_id is not null then 'code_conflict'
      when m_dup.public_id is not null then 'possible_duplicate'
      else 'new'
    end,
    coalesce(m_osm.public_id, m_code.public_id, m_dup.public_id)
  from q
  left join lateral (
    select s.public_id from public.railway_stations s
    where q.osm_id is not null and s.osm_element_type = q.osm_type and s.osm_element_id = q.osm_id
    limit 1
  ) m_osm on true
  left join lateral (
    select s.public_id from public.railway_stations s
    where q.code is not null and s.code = q.code
    limit 1
  ) m_code on true
  left join lateral (
    -- nama sama dalam 25 km (atau koordinat lama belum diketahui), ATAU titik sangat berdekatan (<150 m)
    select s.public_id from public.railway_stations s
    where (s.name_normalized = q.nn
           and (s.geom is null or extensions.st_dwithin(s.geom::extensions.geography, q.pt, 25000)))
       or (s.geom is not null and extensions.st_dwithin(s.geom::extensions.geography, q.pt, 150))
    limit 1
  ) m_dup on true;
$$;
revoke all on function private.classify_station_rows(jsonb) from public, anon;
grant execute on function private.classify_station_rows(jsonb) to authenticated;

-- Dry-run (p_commit=false) atau eksekusi (p_commit=true). Berjalan sebagai pemanggil sehingga
-- RLS tetap berlaku: penyisipan hanya berhasil untuk admin.
create function public.import_stations(
  p_rows jsonb,
  p_source_id uuid,
  p_batch_id uuid default null,
  p_commit boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_counts jsonb;
  v_details jsonb;
  v_inserted int := 0;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'p_rows harus berupa array JSON';
  end if;
  if jsonb_array_length(p_rows) > 1000 then
    raise exception 'Maksimal 1000 baris per panggilan';
  end if;

  select coalesce(jsonb_object_agg(a.status, a.n), '{}'::jsonb) into v_counts
  from (select c.status, count(*) as n from private.classify_station_rows(p_rows) c group by c.status) a;

  select coalesce(jsonb_agg(jsonb_build_object('idx', d.idx, 'status', d.status, 'matched', d.matched_public_id) order by d.idx), '[]'::jsonb)
  into v_details
  from (
    select c.idx, c.status, c.matched_public_id
    from private.classify_station_rows(p_rows) c
    where c.status <> 'new'
    order by c.idx
    limit 200
  ) d;

  if p_commit then
    insert into public.railway_stations
      (name, alt_names, code, geom, osm_element_type, osm_element_id,
       source_id, source_reference, verification_status, import_batch_id)
    select
      c.r_name, c.r_alt_names, c.r_code,
      extensions.st_setsrid(extensions.st_makepoint(c.r_lng, c.r_lat), 4326),
      c.r_osm_type, c.r_osm_id,
      p_source_id, c.r_source_reference, 'unverified', p_batch_id
    from private.classify_station_rows(p_rows) c
    where c.status = 'new'
    on conflict do nothing;
    get diagnostics v_inserted = row_count;
  end if;

  return jsonb_build_object('counts', v_counts, 'details', v_details, 'inserted', v_inserted);
end;
$$;
revoke all on function public.import_stations(jsonb, uuid, uuid, boolean) from public, anon;
grant execute on function public.import_stations(jsonb, uuid, uuid, boolean) to authenticated;
