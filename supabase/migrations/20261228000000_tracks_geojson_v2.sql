-- Jalur per tingkat zoom (aditif; tracks_geojson lama tetap ada).
-- Tingkat 1: lintas utama/cabang/kecepatan tinggi. 2: + light_rail/tourist/industrial.
-- 3: + crossover/other. 4: semua (siding, yard). Urut menurut kepentingan, lalu panjang; maks 5000 fitur.
create function public.tracks_geojson_v2(
  p_min_lng double precision, p_min_lat double precision,
  p_max_lng double precision, p_max_lat double precision,
  p_tolerance double precision default 0.0005,
  p_level integer default 4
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
      'properties', jsonb_build_object('id', t.id, 'type', t.track_type, 'cls', t.infra_class)
    )), '[]'::jsonb)
  )
  from (
    select id, track_type, infra_class, geom,
      case infra_class when 'high_speed' then 0 when 'main' then 1 when 'branch' then 2
        when 'light_rail' then 3 when 'tourist' then 3 when 'industrial' then 4
        when 'crossover' then 5 when 'other' then 5 else 6 end as rank
    from public.railway_tracks
    where extensions.st_intersects(geom, extensions.st_makeenvelope(p_min_lng, p_min_lat, p_max_lng, p_max_lat, 4326))
      and case
            when p_level <= 1 then infra_class in ('main', 'branch', 'high_speed')
            when p_level = 2 then infra_class in ('main', 'branch', 'high_speed', 'light_rail', 'tourist', 'industrial')
            when p_level = 3 then infra_class not in ('siding', 'yard')
            else true
          end
    order by rank, extensions.st_length(geom) desc, id
    limit 5000
  ) t;
$$;
grant execute on function public.tracks_geojson_v2(double precision, double precision, double precision, double precision, double precision, integer) to anon, authenticated;
