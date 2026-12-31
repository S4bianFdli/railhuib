-- Tinjauan admin untuk segmen rel berstatus needs_review (mis. cabang tanpa jalur utama di komponennya).
-- Hanya menambah dua fungsi; memakai mekanisme existing review_status = 'approved' → routing 'validated' pada analisis berikutnya.
create or replace function public.admin_track_review_list(p_west double precision, p_south double precision, p_east double precision, p_north double precision)
returns table (id uuid, reasons text, review_status text, infra_class text, length_m integer, geojson jsonb)
language sql stable security definer set search_path = '' as $$
  select s.id, array_to_string(s.routing_reasons, ','), s.review_status, s.infra_class, round(extensions.st_length(s.geom::extensions.geography))::int,
         extensions.st_asgeojson(s.geom)::jsonb
  from public.railway_track_staging s
  where (select private.is_admin())
    and s.railway_group = 'operating'
    and (s.routing_status = 'needs_review' or s.review_status <> 'none')
    and extensions.st_intersects(s.geom, extensions.st_makeenvelope(p_west, p_south, p_east, p_north, 4326))
  order by s.id
  limit 300;
$$;
revoke all on function public.admin_track_review_list(double precision, double precision, double precision, double precision) from public, anon;
grant execute on function public.admin_track_review_list(double precision, double precision, double precision, double precision) to authenticated;

create or replace function public.admin_track_review_set(p_ids uuid[], p_decision text, p_note text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not (select private.is_admin()) then raise exception 'Khusus Admin.' using errcode = '42501'; end if;
  if p_decision not in ('approved', 'excluded', 'none') then raise exception 'Keputusan tidak valid.'; end if;
  if cardinality(p_ids) is null or cardinality(p_ids) > 300 then raise exception 'Maksimal 300 segmen.'; end if;
  update public.railway_track_staging s set review_status = p_decision
   where s.id = any (p_ids) and s.railway_group = 'operating' and (s.routing_status = 'needs_review' or s.review_status <> 'none');
  get diagnostics n = row_count;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values ((select auth.uid()), 'track.review.' || p_decision, 'railway_track_staging', 'batch', jsonb_build_object('count', n, 'ids', p_ids, 'note', p_note));
  return n;
end $$;
revoke all on function public.admin_track_review_set(uuid[], text, text) from public, anon;
grant execute on function public.admin_track_review_set(uuid[], text, text) to authenticated;
