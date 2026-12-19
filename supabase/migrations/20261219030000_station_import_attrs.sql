-- Impor stasiun: dukung koordinat kosong (geom NULL) dan atribut provinsi / daop-divre / status operasi.
-- Menambah sumber data "TrackKA Master Stasiun" (kompilasi; lisensi perlu diverifikasi).

insert into public.geographic_data_sources (name, url, license, attribution, notes)
values (
  'TrackKA Master Stasiun',
  'https://id.wikipedia.org',
  'Belum diverifikasi (daftar dari Wikipedia; koordinat dari BIG, BNPB, OSM)',
  'Wikipedia (daftar stasiun); BIG RBI/Satu Peta; BNPB; OpenStreetMap contributors (ODbL) bila relevan',
  'Dataset kompilasi milik pengelola. Seluruh baris diimpor unverified; wajib diverifikasi terhadap data resmi dan lisensi tiap sumber diperiksa sebelum publikasi.'
)
on conflict (name) do nothing;

drop function public.import_stations(jsonb, uuid, uuid, boolean);
drop function private.classify_station_rows(jsonb);

create function private.classify_station_rows(p_rows jsonb)
returns table (
  idx int, r_name text, r_alt_names text[], r_code text, r_lat float8, r_lng float8,
  r_osm_type text, r_osm_id bigint, r_source_reference text,
  r_province text, r_daop_divre text, r_status text,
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
      nullif(t.x ->> 'source_reference', '') as source_reference,
      nullif(btrim(t.x ->> 'province'), '') as province,
      nullif(btrim(t.x ->> 'daop_divre'), '') as daop_divre,
      nullif(btrim(t.x ->> 'status'), '') as status
    from jsonb_array_elements(p_rows) as t(x)
  ), q as (
    select
      r.*,
      regexp_replace(lower(r.name), '^(stasiun|halte)\s+', '') as nn,
      case when r.lat is not null and r.lng is not null
        then extensions.st_setsrid(extensions.st_makepoint(r.lng, r.lat), 4326)::extensions.geography
      end as pt
    from r
  )
  select
    q.idx, q.name, q.alt_names, q.code, q.lat, q.lng, q.osm_type, q.osm_id, q.source_reference,
    q.province, q.daop_divre, q.status,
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
    -- Nama sama dan (dalam 25 km, ATAU salah satu koordinat belum diketahui dan provinsi tidak bertentangan),
    -- ATAU titik sangat berdekatan (<150 m).
    select s.public_id from public.railway_stations s
    where (
        s.name_normalized = q.nn
        and (
          (q.pt is not null and s.geom is not null and extensions.st_dwithin(s.geom::extensions.geography, q.pt, 25000))
          or ((q.pt is null or s.geom is null)
              and (s.province is null or q.province is null or lower(s.province) = lower(q.province)))
        )
      )
      or (q.pt is not null and s.geom is not null and extensions.st_dwithin(s.geom::extensions.geography, q.pt, 150))
    limit 1
  ) m_dup on true;
$$;
revoke all on function private.classify_station_rows(jsonb) from public, anon;
grant execute on function private.classify_station_rows(jsonb) to authenticated;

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
       province, daop_divre, status,
       source_id, source_reference, verification_status, import_batch_id)
    select
      c.r_name, c.r_alt_names, c.r_code,
      case when c.r_lat is not null and c.r_lng is not null
        then extensions.st_setsrid(extensions.st_makepoint(c.r_lng, c.r_lat), 4326) end,
      c.r_osm_type, c.r_osm_id,
      c.r_province, c.r_daop_divre, c.r_status,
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
