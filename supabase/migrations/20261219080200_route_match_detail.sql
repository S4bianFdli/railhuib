-- Detail satu hasil pencocokan (admin): geometri kandidat (juga untuk needs_review), stasiun, riwayat perubahan.
create or replace function public.route_match_detail(p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare m public.railway_route_matches; sa public.railway_stations; sb public.railway_stations; hist jsonb;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  select * into m from public.railway_route_matches where id = p_id;
  if not found then raise exception 'Rute tidak ditemukan' using errcode = 'P0002'; end if;
  select * into sa from public.railway_stations where id = m.from_station_id;
  select * into sb from public.railway_stations where id = m.to_station_id;
  select coalesce(jsonb_agg(jsonb_build_object('at', h.created_at, 'action', h.action, 'by', h.changed_by,
           'status', h.after_data ->> 'status', 'reason', h.after_data ->> 'reason', 'review', h.after_data ->> 'review_status',
           'note', h.after_data ->> 'review_note', 'stale', h.after_data ->> 'stale') order by h.created_at desc), '[]'::jsonb)
    into hist from (select * from public.geographic_change_history
                    where entity_type = 'railway_route_matches' and entity_id = p_id order by created_at desc limit 50) h;
  return jsonb_build_object(
    'id', m.id, 'status', m.status, 'reason', m.reason, 'reviewStatus', m.review_status, 'reviewNote', m.review_note,
    'reviewedAt', m.reviewed_at, 'stale', m.stale, 'staleReason', m.stale_reason, 'matchedAt', m.matched_at,
    'lengthM', m.length_m, 'straightM', m.straight_m, 'detourRatio', m.detour_ratio, 'snapFromM', m.snap_from_m, 'snapToM', m.snap_to_m,
    'trackIds', m.track_ids, 'algorithm', m.algorithm_version, 'params', m.params,
    'path', case when m.path is null then null else (extensions.st_asgeojson(m.path, 6)::jsonb) -> 'coordinates' end,
    'from', jsonb_build_object('publicId', sa.public_id, 'name', sa.name, 'code', sa.code, 'lng', extensions.st_x(sa.geom), 'lat', extensions.st_y(sa.geom)),
    'to', jsonb_build_object('publicId', sb.public_id, 'name', sb.name, 'code', sb.code, 'lng', extensions.st_x(sb.geom), 'lat', extensions.st_y(sb.geom)),
    'history', hist);
end $$;
grant execute on function public.route_match_detail(uuid) to authenticated;
