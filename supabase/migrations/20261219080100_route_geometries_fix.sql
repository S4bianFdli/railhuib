-- Perbaikan hasil uji: route_match_geometries dipanggil anon tidak boleh bergantung pada schema private.
-- Versi akhir: SECURITY INVOKER dengan kondisi "usable" di-inline (RLS tetap berlaku).
alter function private.route_match_usable(text, text, boolean) set search_path = '';
create or replace function public.route_match_geometries(p_ids uuid[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(m.id::text, jsonb_build_object(
    'c', (extensions.st_asgeojson(m.path, 6)::jsonb) -> 'coordinates', 'a', m.from_station_id, 'b', m.to_station_id)), '{}'::jsonb)
  from public.railway_route_matches m
  where m.id = any (p_ids[1:100]) and not m.stale
    and ((m.status = 'matched' and m.review_status <> 'rejected') or (m.status = 'needs_review' and m.review_status = 'approved'));
$$;
grant execute on function public.route_match_geometries(uuid[]) to anon, authenticated;
