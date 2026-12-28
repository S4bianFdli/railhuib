-- Langkah routing dipecah menjadi routing_a / routing_b / routing_c agar tiap panggilan di bawah batas 8 dtk PostgREST.
-- Di production 'routing' utuh memakan ±15 dtk (17.741 segmen) dan kena statement timeout.
-- 'routing' (dan 'all') tetap ada dan menjalankan a+b+c berurutan (perilaku & hasil sama). Tanpa DROP; hak akses tidak berubah.

create or replace function public.analyze_track_source(p_source uuid, p_step text default 'all')
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r jsonb := '{}'::jsonb; v_rem int;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  if p_step not in ('all', 'region', 'duplicates', 'routing', 'routing_a', 'routing_b', 'routing_c', 'gaps') then raise exception 'Langkah tidak dikenal' using errcode = '22023'; end if;

  if p_step in ('all', 'region') then
    update public.railway_track_staging s set region = t.region, region_status = t.region_status,
      issues = case when t.region_status = 'crossing' then array_append(array_remove(s.issues, 'REGION_CROSSING'), 'REGION_CROSSING')
                    when t.region_status = 'unknown' then array_append(array_remove(s.issues, 'REGION_UNKNOWN'), 'REGION_UNKNOWN') else s.issues end,
      validation_status = case when t.region_status in ('crossing', 'unknown') and s.validation_status = 'valid' then 'warning' else s.validation_status end
    from (select x.id, rg.region, rg.region_status
          from (select id, geom from public.railway_track_staging where source_id = p_source and region_status = 'pending' order by id limit 3000) x
          cross join lateral private.track_region(x.geom) rg) t
    where s.id = t.id;
    select count(*) into v_rem from public.railway_track_staging where source_id = p_source and region_status = 'pending';
    r := r || jsonb_build_object('region_remaining', v_rem);
    if p_step = 'all' then
      while v_rem > 0 loop
        perform public.analyze_track_source(p_source, 'region');
        select count(*) into v_rem from public.railway_track_staging where source_id = p_source and region_status = 'pending';
      end loop;
    end if;
  end if;

  if p_step in ('all', 'duplicates') then
    -- canonical = osm_id terkecil; alias tetap tersimpan lengkap (atribut + provenance)
    update public.railway_track_staging s set canonical_osm_id = g.cid,
      issues = case when s.osm_id <> g.cid then array_append(array_remove(s.issues, 'DUPLICATE_GEOMETRY'), 'DUPLICATE_GEOMETRY') else s.issues end,
      validation_status = case when s.osm_id <> g.cid and s.validation_status = 'valid' then 'warning' else s.validation_status end
    from (select source_id, geom_key, min(osm_id) cid from public.railway_track_staging where source_id = p_source and validation_status <> 'rejected' group by 1, 2) g
    where s.source_id = g.source_id and s.geom_key = g.geom_key and s.validation_status <> 'rejected';
  end if;

  if p_step in ('all', 'routing', 'routing_a') then
    if exists (select 1 from public.railway_track_staging where source_id = p_source and region_status = 'pending') then
      raise exception 'Langkah region belum selesai' using errcode = '55000';
    end if;
    -- aturan per baris (belum topologi)
    update public.railway_track_staging s set routing_status = x.st, routing_reasons = x.rs, component_id = null, component_size = null
    from (
      select id,
        case
          when review_status = 'approved' and validation_status <> 'rejected' then 'validated'
          when review_status = 'excluded' then 'excluded'
          when validation_status = 'rejected' then 'excluded'
          when railway_group <> 'operating' then 'excluded'
          when canonical_osm_id is not null and canonical_osm_id <> osm_id then 'excluded'
          when railway_class <> 'rail' then 'excluded'
          when infra_class not in ('main', 'branch', 'crossover') then 'excluded'
          when network in ('standard_1435', 'narrow_other') then 'excluded'
          when gauge_status in ('unknown', 'mixed') or network = 'unknown' then 'needs_review'
          when network = 'conventional_1067' then 'candidate'
          else 'excluded'
        end as st,
        case
          when review_status = 'approved' and validation_status <> 'rejected' then array['ADMIN_APPROVED']
          when review_status = 'excluded' then array['ADMIN_EXCLUDED']
          when validation_status = 'rejected' then array['REJECTED']
          when railway_group <> 'operating' then array['NOT_OPERATING']
          when canonical_osm_id is not null and canonical_osm_id <> osm_id then array['DUPLICATE_ALIAS']
          when railway_class <> 'rail' then array['RAILWAY_' || upper(railway_class)]
          when infra_class not in ('main', 'branch', 'crossover') then array['CLASS_' || upper(infra_class)]
          when network in ('standard_1435', 'narrow_other') then array['NETWORK_' || upper(network)]
          when gauge_status = 'unknown' then array['GAUGE_UNKNOWN']
          when gauge_status = 'mixed' or network = 'unknown' then array['GAUGE_MIXED_OR_UNKNOWN_NETWORK']
          else '{}'::text[]
        end as rs
      from public.railway_track_staging where source_id = p_source
    ) x
    where s.id = x.id;

    -- crossover harus berbagi simpul dengan jalur main/branch di KEDUA ujung
    drop table if exists pg_temp._tv;
    create temp table _tv on commit drop as
      select s.id, s.infra_class, extensions.st_astext((dp).geom) as k
      from public.railway_track_staging s cross join lateral extensions.st_dumppoints(s.geom) dp
      where s.source_id = p_source and s.routing_status = 'candidate' and s.infra_class in ('main', 'branch');
    create index on _tv (k);
    update public.railway_track_staging c set routing_status = 'needs_review', routing_reasons = array['DANGLING_CROSSOVER']
    where c.source_id = p_source and c.routing_status = 'candidate' and c.infra_class = 'crossover' and c.review_status = 'none'
      and not (exists (select 1 from _tv v where v.k = extensions.st_astext(extensions.st_startpoint(c.geom)))
           and exists (select 1 from _tv v where v.k = extensions.st_astext(extensions.st_endpoint(c.geom))));
  end if;

  if p_step in ('all', 'routing', 'routing_b') then
    perform private.track_components(p_source);

    -- pecahan terisolasi / komponen tanpa jalur utama: bukan otomatis dapat dilalui
    update public.railway_track_staging c set routing_status = 'needs_review',
      routing_reasons = case when c.component_size < 3 then array['ISOLATED_FRAGMENT'] else array['NO_MAIN_IN_COMPONENT'] end
    where c.source_id = p_source and c.routing_status = 'candidate' and c.review_status = 'none'
      and (c.component_size < 3 or not exists (select 1 from public.railway_track_staging m
            where m.source_id = p_source and m.component_id = c.component_id and m.routing_status = 'candidate' and m.infra_class = 'main'));
  end if;

  if p_step in ('all', 'routing', 'routing_c') then
    update public.railway_track_staging set routing_status = 'validated', routing_reasons = array['PASSED_AUTO_CHECKS']
    where source_id = p_source and routing_status = 'candidate' and review_status = 'none';
    perform private.track_components(p_source);
  end if;

  if p_step in ('all', 'gaps') then
    -- ujung menggantung (tak berbagi simpul) dekat jalur komponen lain (<=15 m): hanya DICATAT untuk ditinjau
    delete from public.railway_track_gap_candidates where source_id = p_source and status = 'review';
    drop table if exists pg_temp._gv;
    create temp table _gv on commit drop as
      select s.id, extensions.st_astext((dp).geom) as k
      from public.railway_track_staging s cross join lateral extensions.st_dumppoints(s.geom) dp
      where s.source_id = p_source and s.routing_status = 'validated';
    create index on _gv (k);
    insert into public.railway_track_gap_candidates (source_id, staging_a, staging_b, point_a, distance_m)
    select distinct on (e.id, b.id) p_source, e.id, b.id, e.pt, extensions.st_distance(e.pt::extensions.geography, b.geom::extensions.geography)
    from (
      select s.id, s.component_id, p.pt from public.railway_track_staging s
      cross join lateral (values (extensions.st_startpoint(s.geom)), (extensions.st_endpoint(s.geom))) p(pt)
      where s.source_id = p_source and s.routing_status = 'validated'
        and not exists (select 1 from _gv v where v.k = extensions.st_astext(p.pt) and v.id <> s.id)
    ) e
    join public.railway_track_staging b on b.source_id = p_source and b.routing_status in ('validated', 'needs_review') and b.id <> e.id
      and b.component_id is distinct from e.component_id and extensions.st_dwithin(b.geom, e.pt, 0.00015)
    where extensions.st_distance(e.pt::extensions.geography, b.geom::extensions.geography) <= 15
    order by e.id, b.id;
  end if;

  r := r || (select jsonb_build_object(
    'rows', count(*),
    'by_routing', (select jsonb_object_agg(routing_status, n) from (select routing_status, count(*) n from public.railway_track_staging where source_id = p_source group by 1) a),
    'by_validation', (select jsonb_object_agg(validation_status, n) from (select validation_status, count(*) n from public.railway_track_staging where source_id = p_source group by 1) a),
    'validated_components', (select count(distinct component_id) from public.railway_track_staging where source_id = p_source and routing_status = 'validated'),
    'gap_candidates', (select count(*) from public.railway_track_gap_candidates where source_id = p_source and status = 'review'))
    from public.railway_track_staging where source_id = p_source);
  return r;
end $$;
