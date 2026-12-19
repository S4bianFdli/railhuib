-- Impor geometri jalur (potongan OSM way), pengambilan jalur per viewport, dan tampilan konektivitas.
-- Tidak ada topologi/konektivitas yang diturunkan otomatis: hubungan stasiun diisi Admin (railway_network_connections).

create index if not exists railway_tracks_osm_way_ids_idx on public.railway_tracks using gin (osm_way_ids);

create function private.classify_track_rows(p_rows jsonb)
returns table (
  idx int, r_geom extensions.geometry, r_osm_way_id bigint, r_track_type text, r_source_reference text, status text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with r as (
    select
      (t.x ->> 'idx')::int as idx,
      extensions.st_multi(extensions.st_setsrid(extensions.st_geomfromgeojson((t.x -> 'geometry')::text), 4326)) as geom,
      nullif(t.x ->> 'osm_way_id', '')::bigint as osm_way_id,
      coalesce(nullif(t.x ->> 'track_type', ''), 'unknown') as track_type,
      nullif(t.x ->> 'source_reference', '') as source_reference
    from jsonb_array_elements(p_rows) as t(x)
  )
  select
    r.idx, r.geom, r.osm_way_id, r.track_type, r.source_reference,
    case
      when r.track_type not in ('single', 'double', 'multiple', 'siding', 'unknown') then 'invalid_type'
      when extensions.geometrytype(r.geom) <> 'MULTILINESTRING' or extensions.st_isempty(r.geom) then 'invalid_geometry'
      when not extensions.st_within(r.geom, extensions.st_makeenvelope(94.5, -11.5, 141.5, 6.5, 4326)) then 'out_of_bounds'
      when r.osm_way_id is not null and exists (
        select 1 from public.railway_tracks t where t.osm_way_ids @> array[r.osm_way_id]
      ) then 'exists_osm'
      else 'new'
    end
  from r;
$$;
revoke all on function private.classify_track_rows(jsonb) from public, anon;
grant execute on function private.classify_track_rows(jsonb) to authenticated;

create function public.import_tracks(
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
  if jsonb_array_length(p_rows) > 500 then
    raise exception 'Maksimal 500 baris per panggilan';
  end if;

  select coalesce(jsonb_object_agg(a.status, a.n), '{}'::jsonb) into v_counts
  from (select c.status, count(*) as n from private.classify_track_rows(p_rows) c group by c.status) a;

  select coalesce(jsonb_agg(jsonb_build_object('idx', d.idx, 'status', d.status, 'matched', null) order by d.idx), '[]'::jsonb)
  into v_details
  from (
    select c.idx, c.status from private.classify_track_rows(p_rows) c
    where c.status <> 'new' order by c.idx limit 200
  ) d;

  if p_commit then
    insert into public.railway_tracks
      (geom, track_type, osm_way_ids, geometry_status, source_id, source_reference, verification_status)
    select
      c.r_geom, c.r_track_type,
      case when c.r_osm_way_id is null then '{}'::bigint[] else array[c.r_osm_way_id] end,
      'incomplete', p_source_id, c.r_source_reference, 'unverified'
    from private.classify_track_rows(p_rows) c
    where c.status = 'new';
    get diagnostics v_inserted = row_count;
  end if;

  return jsonb_build_object('counts', v_counts, 'details', v_details, 'inserted', v_inserted);
end;
$$;
revoke all on function public.import_tracks(jsonb, uuid, uuid, boolean) from public, anon;
grant execute on function public.import_tracks(jsonb, uuid, uuid, boolean) to authenticated;

-- Jalur dalam kotak pandang, disederhanakan sesuai toleransi (derajat). Publik; maks 3000 fitur.
create function public.tracks_geojson(
  p_min_lng double precision, p_min_lat double precision,
  p_max_lng double precision, p_max_lat double precision,
  p_tolerance double precision default 0.0005
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'type', 'FeatureCollection',
    'features', coalesce(jsonb_agg(jsonb_build_object(
      'type', 'Feature',
      'geometry', extensions.st_asgeojson(
        case when p_tolerance > 0 then extensions.st_simplifypreservetopology(t.geom, least(p_tolerance, 0.05)) else t.geom end, 6
      )::jsonb,
      'properties', jsonb_build_object('id', t.id, 'type', t.track_type, 'status', t.geometry_status, 'verification', t.verification_status)
    )), '[]'::jsonb)
  )
  from (
    select * from public.railway_tracks
    where extensions.st_intersects(geom, extensions.st_makeenvelope(p_min_lng, p_min_lat, p_max_lng, p_max_lat, 4326))
    order by id
    limit 3000
  ) t;
$$;
grant execute on function public.tracks_geojson(double precision, double precision, double precision, double precision, double precision) to anon, authenticated;

create view public.railway_connections_public with (security_invoker = true) as
select c.id, fs.public_id as from_station, ts.public_id as to_station,
       c.track_id, c.line_type, c.geometry_status, c.verification_status, c.source_reference, c.created_at
from public.railway_network_connections c
join public.railway_stations fs on fs.id = c.from_station_id
join public.railway_stations ts on ts.id = c.to_station_id;
revoke all on public.railway_connections_public from anon, authenticated;
grant select on public.railway_connections_public to anon, authenticated;
