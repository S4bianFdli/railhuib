-- Pipeline jalur: impor per potongan (idempoten) -> analisis -> tinjauan Admin -> promosi. ADITIF (tanpa DROP).

-- Kandidat celah (ujung menggantung dekat jalur komponen lain): hanya DICATAT untuk ditinjau, tidak pernah disambung otomatis.
create table public.railway_track_gap_candidates (
  id         uuid primary key default gen_random_uuid(),
  source_id  uuid not null references public.geographic_data_sources (id),
  staging_a  uuid not null references public.railway_track_staging (id) on delete cascade,
  staging_b  uuid not null references public.railway_track_staging (id) on delete cascade,
  point_a    extensions.geometry(Point, 4326) not null,
  distance_m double precision not null,
  status     text not null default 'review' check (status in ('review', 'dismissed', 'confirmed')),
  created_at timestamptz not null default now()
);
create index railway_track_gap_candidates_source_idx on public.railway_track_gap_candidates (source_id, status);
create index railway_track_gap_candidates_a_idx on public.railway_track_gap_candidates (staging_a);
create index railway_track_gap_candidates_b_idx on public.railway_track_gap_candidates (staging_b);
alter table public.railway_track_gap_candidates enable row level security;
create policy railway_track_gap_candidates_admin_select on public.railway_track_gap_candidates for select to authenticated using ((select private.is_admin()));
create policy railway_track_gap_candidates_admin_insert on public.railway_track_gap_candidates for insert to authenticated with check ((select private.is_admin()));
create policy railway_track_gap_candidates_admin_update on public.railway_track_gap_candidates for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy railway_track_gap_candidates_admin_delete on public.railway_track_gap_candidates for delete to authenticated using ((select private.is_admin()));
revoke all on public.railway_track_gap_candidates from anon;

-- Kandidat penempelan stasiun ke jalur. Koordinat stasiun TIDAK diubah; snap_point disimpan terpisah.
create table public.railway_station_track_candidates (
  id          uuid primary key default gen_random_uuid(),
  station_id  uuid not null references public.railway_stations (id) on delete cascade,
  staging_id  uuid not null references public.railway_track_staging (id) on delete cascade,
  distance_m  double precision not null,
  snap_point  extensions.geometry(Point, 4326) not null,
  rank        integer not null,
  match_class text not null check (match_class in ('strong', 'review', 'weak')),
  flags       text[] not null default '{}',
  component_id integer,
  status      text not null default 'proposed' check (status in ('proposed', 'confirmed', 'rejected')),
  needs_manual_review boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (station_id, staging_id)
);
create index railway_station_track_candidates_station_idx on public.railway_station_track_candidates (station_id, rank);
create index railway_station_track_candidates_staging_idx on public.railway_station_track_candidates (staging_id);
alter table public.railway_station_track_candidates enable row level security;
create policy railway_station_track_candidates_admin_select on public.railway_station_track_candidates for select to authenticated using ((select private.is_admin()));
create policy railway_station_track_candidates_admin_insert on public.railway_station_track_candidates for insert to authenticated with check ((select private.is_admin()));
create policy railway_station_track_candidates_admin_update on public.railway_station_track_candidates for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy railway_station_track_candidates_admin_delete on public.railway_station_track_candidates for delete to authenticated using ((select private.is_admin()));
revoke all on public.railway_station_track_candidates from anon;

-- ---------------------------------------------------------------------------
-- Impor satu potongan (<=500 fitur). Idempoten: upsert menurut (source_id, osm_id) dan hash isi.
-- Satu potongan = satu transaksi; kegagalan potongan tidak menyentuh potongan lain.
-- ---------------------------------------------------------------------------
create function public.stage_track_chunk(p_source uuid, p_batch uuid, p_chunk integer, p_features jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  n int; v_ins int := 0; v_upd int := 0; v_rej int := 0; v_dup int := 0; v_detail jsonb;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  if jsonb_typeof(p_features) is distinct from 'array' then raise exception 'p_features harus array' using errcode = '22023'; end if;
  n := jsonb_array_length(p_features);
  if n > 500 then raise exception 'Maksimal 500 fitur per potongan' using errcode = '22023'; end if;
  if p_chunk < 0 then raise exception 'Nomor potongan tidak valid' using errcode = '22023'; end if;

  drop table if exists pg_temp._tc;
  create temp table _tc on commit drop as
  select x.ord, x.feat, md5(x.feat::text) as h, t.*
  from jsonb_array_elements(p_features) with ordinality as x(feat, ord)
  cross join lateral private.track_normalize(x.feat) t;

  -- baris yang tak dapat disimpan (tanpa geometri/OSM ID) dan duplikat OSM ID dalam potongan yang sama
  with ranked as (select ord, row_number() over (partition by osm_id order by ord) rn from _tc where geom is not null and osm_id is not null)
  update _tc set reject_reason = 'DUPLICATE_OSM_ID_IN_CHUNK', validation_status = 'rejected', geom = null
  where ord in (select ord from ranked where rn > 1);
  select count(*) into v_rej from _tc where geom is null;
  select coalesce(jsonb_agg(jsonb_build_object('osm_id', osm_id, 'reason', reject_reason) order by ord) filter (where geom is null), '[]'::jsonb)
    into v_detail from (select * from _tc where geom is null limit 50) d;

  with up as (
    insert into public.railway_track_staging as s
      (source_id, batch_id, osm_id, raw_properties, geom, content_hash, railway_class, railway_group, name, usage, service, gauge_raw, gauge_mm,
       gauge_status, network, electrified, operator, operator_canonical, max_speed_kmh, bridge, tunnel, length_m, infra_class, geom_key,
       issues, validation_status, routing_status, routing_reasons)
    select p_source, p_batch, c.osm_id, c.feat -> 'properties', c.geom, c.h, c.railway_class, c.railway_group, c.name, c.usage, c.service, c.gauge_raw, c.gauge_mm,
           c.gauge_status, c.network, c.electrified, c.operator, c.operator_canonical, c.max_speed_kmh, c.bridge, c.tunnel, c.length_m, c.infra_class, c.geom_key,
           c.issues, c.validation_status, 'not_evaluated', '{}'
    from _tc c where c.geom is not null
    on conflict (source_id, osm_id) do update set
      batch_id = excluded.batch_id, raw_properties = excluded.raw_properties, geom = excluded.geom, content_hash = excluded.content_hash,
      railway_class = excluded.railway_class, railway_group = excluded.railway_group, name = excluded.name, usage = excluded.usage,
      service = excluded.service, gauge_raw = excluded.gauge_raw, gauge_mm = excluded.gauge_mm, gauge_status = excluded.gauge_status,
      network = excluded.network, electrified = excluded.electrified, operator = excluded.operator, operator_canonical = excluded.operator_canonical,
      max_speed_kmh = excluded.max_speed_kmh, bridge = excluded.bridge, tunnel = excluded.tunnel, length_m = excluded.length_m,
      infra_class = excluded.infra_class, geom_key = excluded.geom_key,
      issues = excluded.issues || (case when s.promoted_at is not null then array['CHANGED_AFTER_PROMOTION'] else '{}'::text[] end),
      validation_status = excluded.validation_status,
      region = null, region_status = 'pending', canonical_osm_id = null, component_id = null, component_size = null,
      routing_status = 'not_evaluated', routing_reasons = '{}', review_status = 'none', review_note = null
    where s.content_hash is distinct from excluded.content_hash
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into v_ins, v_upd from up;

  insert into public.railway_track_import_chunks as ch (batch_id, chunk_no, status, received, inserted, updated, unchanged, rejected, detail, error)
  values (p_batch, p_chunk, 'done', n, v_ins, v_upd, n - v_rej - v_ins - v_upd, v_rej, v_detail, null)
  on conflict (batch_id, chunk_no) do update set status = 'done', received = excluded.received, inserted = excluded.inserted,
    updated = excluded.updated, unchanged = excluded.unchanged, rejected = excluded.rejected, detail = excluded.detail, error = null, updated_at = now();

  return jsonb_build_object('received', n, 'inserted', v_ins, 'updated', v_upd, 'unchanged', n - v_rej - v_ins - v_upd, 'rejected', v_rej, 'detail', v_detail);
end $$;
revoke all on function public.stage_track_chunk(uuid, uuid, integer, jsonb) from public, anon;
grant execute on function public.stage_track_chunk(uuid, uuid, integer, jsonb) to authenticated;

-- Catat kegagalan satu potongan (dipanggil API setelah stage_track_chunk gagal/dibatalkan; transaksi potongan sudah ter-rollback).
create function public.record_track_chunk_failure(p_batch uuid, p_chunk integer, p_error text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  insert into public.railway_track_import_chunks (batch_id, chunk_no, status, error)
  values (p_batch, p_chunk, 'failed', left(p_error, 500))
  on conflict (batch_id, chunk_no) do update set status = case when public.railway_track_import_chunks.status = 'done' then 'done' else 'failed' end,
    error = case when public.railway_track_import_chunks.status = 'done' then null else excluded.error end, updated_at = now();
end $$;
revoke all on function public.record_track_chunk_failure(uuid, integer, text) from public, anon;
grant execute on function public.record_track_chunk_failure(uuid, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Analisis lintas-baris, dibagi LANGKAH agar tiap panggilan RPC singkat (batas statement_timeout API):
--   region (per 3000 baris; panggil ulang sampai remaining=0) -> duplicates -> routing -> gaps ; 'all' menjalankan semuanya.
-- Idempoten. Keputusan Admin (review_status <> 'none') tidak ditimpa.
-- Konektivitas = simpul koordinat BERSAMA (kunci teks koordinat identik), bukan kedekatan.
-- ---------------------------------------------------------------------------
create function public.analyze_track_source(p_source uuid, p_step text default 'all')
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r jsonb := '{}'::jsonb; v_rem int;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  if p_step not in ('all', 'region', 'duplicates', 'routing', 'gaps') then raise exception 'Langkah tidak dikenal' using errcode = '22023'; end if;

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

  if p_step in ('all', 'routing') then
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
    perform private.track_components(p_source);

    -- pecahan terisolasi / komponen tanpa jalur utama: bukan otomatis dapat dilalui
    update public.railway_track_staging c set routing_status = 'needs_review',
      routing_reasons = case when c.component_size < 3 then array['ISOLATED_FRAGMENT'] else array['NO_MAIN_IN_COMPONENT'] end
    where c.source_id = p_source and c.routing_status = 'candidate' and c.review_status = 'none'
      and (c.component_size < 3 or not exists (select 1 from public.railway_track_staging m
            where m.source_id = p_source and m.component_id = c.component_id and m.routing_status = 'candidate' and m.infra_class = 'main'));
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
revoke all on function public.analyze_track_source(uuid, text) from public, anon;
grant execute on function public.analyze_track_source(uuid, text) to authenticated;

-- Komponen terhubung dari kandidat/validated (simpul koordinat sama). security definer tidak dipakai: dipanggil dari fungsi invoker admin.
create function private.track_components(p_source uuid) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  update public.railway_track_staging set component_id = null, component_size = null
  where source_id = p_source and (component_id is not null or component_size is not null);
  with cl as (
    select id, extensions.st_clusterdbscan(extensions.st_points(geom), 0, 1) over () as cid
    from public.railway_track_staging where source_id = p_source and routing_status in ('candidate', 'validated')
  ), sz as (select id, cid, count(*) over (partition by cid) n from cl)
  update public.railway_track_staging s set component_id = sz.cid + 1, component_size = sz.n from sz where s.id = sz.id;
end $$;
revoke all on function private.track_components(uuid) from public, anon;
grant execute on function private.track_components(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Tinjauan Admin atas baris needs_review/excluded (keputusan manual, tercatat)
-- ---------------------------------------------------------------------------
create function public.review_track_staging(p_ids uuid[], p_action text, p_note text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  if p_action not in ('approve', 'exclude', 'reset') then raise exception 'Aksi tidak dikenal' using errcode = '22023'; end if;
  if p_action <> 'reset' and (p_note is null or btrim(p_note) = '') then raise exception 'Catatan alasan wajib diisi' using errcode = '22023'; end if;
  if coalesce(array_length(p_ids, 1), 0) > 500 then raise exception 'Maksimal 500 baris' using errcode = '22023'; end if;
  update public.railway_track_staging set
    review_status = case p_action when 'approve' then 'approved' when 'exclude' then 'excluded' else 'none' end,
    review_note = case when p_action = 'reset' then null else p_note end,
    reviewed_by = auth.uid(), reviewed_at = now(),
    routing_status = 'not_evaluated'  -- analisis ulang menetapkan status akhir
  where id = any (p_ids) and promoted_at is null and validation_status <> 'rejected';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.review_track_staging(uuid[], text, text) from public, anon;
grant execute on function public.review_track_staging(uuid[], text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Promosi ke railway_tracks. Satu transaksi; dry-run default. Hanya operating, canonical, valid/warning, sudah dianalisis.
-- is_routable = TRUE hanya untuk routing_status = 'validated'.
-- ---------------------------------------------------------------------------
create function public.promote_track_source(p_source uuid, p_dry_run boolean default true, p_limit integer default 1000)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_elig int; v_exists int; v_new int := 0; v_routable int := 0; v_pending int; v_remaining int;
begin
  p_limit := least(greatest(coalesce(p_limit, 1000), 1), 5000);
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  select count(*) into v_pending from public.railway_track_staging where source_id = p_source and routing_status = 'not_evaluated' and validation_status <> 'rejected' and railway_group = 'operating';
  if v_pending > 0 then raise exception 'Masih % baris belum dianalisis; jalankan analyze_track_source dahulu', v_pending using errcode = '55000'; end if;

  drop table if exists pg_temp._elig;
  create temp table _elig on commit drop as
  select s.* from public.railway_track_staging s
  where s.source_id = p_source and s.railway_group = 'operating' and s.validation_status in ('valid', 'warning')
    and s.canonical_osm_id = s.osm_id and s.promoted_track_id is null
  order by s.osm_id limit p_limit;
  select count(*) into v_elig from _elig;
  select count(*) into v_remaining from public.railway_track_staging s
  where s.source_id = p_source and s.railway_group = 'operating' and s.validation_status in ('valid', 'warning') and s.canonical_osm_id = s.osm_id and s.promoted_track_id is null;
  select count(*) into v_exists from _elig e where exists (select 1 from public.railway_tracks t where t.osm_way_ids @> array[e.osm_id]);

  if not p_dry_run then
    with grp as (
      select e.id as sid, array_agg(m.osm_id order by m.osm_id) as ids,
             jsonb_agg(jsonb_build_object('osm_id', m.osm_id, 'properties', m.raw_properties, 'issues', to_jsonb(m.issues)) order by m.osm_id) as attrs
      from _elig e join public.railway_track_staging m on m.source_id = e.source_id and m.geom_key = e.geom_key and m.validation_status <> 'rejected' and m.canonical_osm_id = e.osm_id
      where not exists (select 1 from public.railway_tracks t where t.osm_way_ids @> array[e.osm_id])
      group by e.id
    ), ins as (
      insert into public.railway_tracks
        (geom, track_type, geometry_status, osm_way_ids, source_id, source_reference, verification_status, is_routable, infra_class, railway_class, network, name,
         usage, service, gauge_mm, gauge_status, electrified, operator, max_speed_kmh, bridge, tunnel, length_m, region, component_id, source_attributes, staging_id)
      select extensions.st_multi(e.geom),
             case when e.infra_class in ('siding', 'yard') then 'siding' else 'unknown' end,
             'complete', g.ids, e.source_id, 'OSM way/' || e.osm_id, 'unverified', (e.routing_status = 'validated'), e.infra_class, e.railway_class, e.network, e.name,
             e.usage, e.service, e.gauge_mm, e.gauge_status, e.electrified, e.operator_canonical, e.max_speed_kmh, e.bridge, e.tunnel, e.length_m, e.region,
             e.component_id, g.attrs, e.id
      from _elig e join grp g on g.sid = e.id
      returning id, staging_id, is_routable
    ), upd as (
      update public.railway_track_staging m set promoted_track_id = i.id, promoted_at = now()
      from ins i join _elig e on e.id = i.staging_id
      where m.source_id = e.source_id and m.geom_key = e.geom_key and m.validation_status <> 'rejected' and m.canonical_osm_id = e.osm_id
      returning m.id
    )
    select (select count(*) from ins), (select count(*) from ins where is_routable) into v_new, v_routable;
  end if;

  return jsonb_build_object('dry_run', p_dry_run, 'eligible', v_elig, 'skipped_existing', v_exists, 'promoted', v_new, 'promoted_routable', v_routable,
    'would_promote', v_elig - v_exists, 'remaining_before', v_remaining);
end $$;
revoke all on function public.promote_track_source(uuid, boolean, integer) from public, anon;
grant execute on function public.promote_track_source(uuid, boolean, integer) to authenticated;

-- Batalkan promosi (hanya baris tak terverifikasi hasil sumber ini). Pengamanan: p_confirm harus true.
create function public.unpromote_track_source(p_source uuid, p_confirm boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  if p_confirm is not true then raise exception 'Setel p_confirm=true untuk membatalkan promosi' using errcode = '22023'; end if;
  update public.railway_track_staging set promoted_at = null where source_id = p_source and promoted_track_id in
    (select id from public.railway_tracks where source_id = p_source and verification_status = 'unverified' and staging_id is not null);
  delete from public.railway_tracks where source_id = p_source and verification_status = 'unverified' and staging_id is not null;
  get diagnostics n = row_count;
  update public.railway_track_staging set promoted_track_id = null, promoted_at = null where source_id = p_source and promoted_track_id is not null and not exists
    (select 1 from public.railway_tracks t where t.id = promoted_track_id);
  return jsonb_build_object('removed', n);
end $$;
revoke all on function public.unpromote_track_source(uuid, boolean) from public, anon;
grant execute on function public.unpromote_track_source(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Kandidat penempelan stasiun -> jalur (koordinat stasiun TIDAK dipindah). Kedekatan = kandidat, bukan bukti konektivitas.
-- ---------------------------------------------------------------------------
create function public.propose_station_track_candidates(p_source uuid, p_max_m integer default 400)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_st int; v_with int; v_without int; v_review int;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  p_max_m := least(greatest(p_max_m, 50), 1000);
  delete from public.railway_station_track_candidates c using public.railway_track_staging s
    where c.staging_id = s.id and s.source_id = p_source and c.status = 'proposed';
  insert into public.railway_station_track_candidates (station_id, staging_id, distance_m, snap_point, rank, match_class, flags, component_id, needs_manual_review)
  select q.station_id, q.staging_id, q.d, q.snap, q.rk,
    case when q.d <= 50 and q.rs = 'validated' then 'strong' when q.d <= 150 then 'review' else 'weak' end,
    array_remove(array[
      case when q.rs <> 'validated' then 'TRACK_NOT_ROUTABLE' end,
      case when q.rk = 1 and q.other_comp then 'AMBIGUOUS_COMPONENTS' end,
      case when q.d > 50 then 'DISTANCE_OVER_50M' end,
      case when q.d > 150 then 'DISTANCE_OVER_150M' end,
      case when q.infra in ('siding', 'yard', 'industrial', 'tourist') then 'NON_MAINLINE_TRACK' end
    ], null),
    q.comp,
    not (q.d <= 50 and q.rs = 'validated' and not q.other_comp and q.rk = 1)
  from (
    select st.id as station_id, t.id as staging_id, t.routing_status rs, t.infra_class infra, t.component_id comp,
           extensions.st_distance(st.geom::extensions.geography, t.geom::extensions.geography) d,
           extensions.st_closestpoint(t.geom, st.geom) snap,
           row_number() over (partition by st.id order by (t.routing_status <> 'validated'), extensions.st_distance(st.geom::extensions.geography, t.geom::extensions.geography)) rk,
           (min(t.component_id) over (partition by st.id) is distinct from max(t.component_id) over (partition by st.id)) other_comp
    from public.railway_stations st
    join public.railway_track_staging t on t.source_id = p_source and t.railway_group = 'operating' and t.validation_status <> 'rejected'
      and t.routing_status in ('validated', 'needs_review', 'excluded') and t.canonical_osm_id = t.osm_id
      and extensions.st_dwithin(t.geom, st.geom, 0.0095)
    where st.geom is not null
  ) q
  where q.d <= p_max_m and q.rk <= 3
  on conflict (station_id, staging_id) do nothing;

  select count(*) into v_st from public.railway_stations where geom is not null;
  select count(distinct station_id) into v_with from public.railway_station_track_candidates c join public.railway_track_staging s on s.id = c.staging_id where s.source_id = p_source;
  select count(distinct station_id) into v_review from public.railway_station_track_candidates c join public.railway_track_staging s on s.id = c.staging_id
    where s.source_id = p_source and c.needs_manual_review and c.rank = 1;
  v_without := v_st - v_with;
  return jsonb_build_object('stations_with_coords', v_st, 'with_candidates', v_with, 'without_candidates', v_without, 'needs_manual_review', v_review);
end $$;
revoke all on function public.propose_station_track_candidates(uuid, integer) from public, anon;
grant execute on function public.propose_station_track_candidates(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Graf routing hanya memakai segmen is_routable (tervalidasi). Fungsi yang sama, filter ditambahkan.
-- ---------------------------------------------------------------------------
create or replace function public.tracks_in_bbox(
  p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision,
  p_limit integer default 20000
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r jsonb; n int;
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  p_limit := least(greatest(p_limit, 1), 50000);
  select coalesce(jsonb_agg(f), '[]'::jsonb), count(*) into r, n from (
    select jsonb_build_object('id', t.id, 'source', t.source_id, 'geometry', extensions.st_asgeojson(t.geom, 7)::jsonb) as f
    from public.railway_tracks t
    where t.is_routable and extensions.st_intersects(t.geom, extensions.st_makeenvelope(p_min_lng, p_min_lat, p_max_lng, p_max_lat, 4326))
    order by t.id limit p_limit + 1
  ) q;
  if n > p_limit then
    return jsonb_build_object('truncated', true, 'features', '[]'::jsonb, 'count', n);
  end if;
  return jsonb_build_object('truncated', false, 'features', r, 'count', n);
end $$;

-- Ringkasan staging untuk halaman Admin (hitungan per kelompok/validasi/routing/wilayah/alasan).
create function public.track_staging_summary(p_source uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if (select private.is_admin()) is not true then raise exception 'Khusus admin' using errcode = '42501'; end if;
  return jsonb_build_object(
    'rows', (select count(*) from public.railway_track_staging where source_id = p_source),
    'by_group', (select coalesce(jsonb_object_agg(railway_group, n), '{}') from (select railway_group, count(*) n from public.railway_track_staging where source_id = p_source group by 1) a),
    'by_validation', (select coalesce(jsonb_object_agg(validation_status, n), '{}') from (select validation_status, count(*) n from public.railway_track_staging where source_id = p_source group by 1) a),
    'by_routing', (select coalesce(jsonb_object_agg(routing_status, n), '{}') from (select routing_status, count(*) n from public.railway_track_staging where source_id = p_source group by 1) a),
    'by_region', (select coalesce(jsonb_object_agg(coalesce(region, 'unknown'), n), '{}') from (select region, count(*) n from public.railway_track_staging where source_id = p_source group by 1) a),
    'review_reasons', (select coalesce(jsonb_object_agg(r, n), '{}') from (select routing_reasons[1] r, count(*) n from public.railway_track_staging where source_id = p_source and routing_status = 'needs_review' group by 1) a),
    'promoted', (select count(*) from public.railway_track_staging where source_id = p_source and promoted_at is not null),
    'gap_candidates', (select count(*) from public.railway_track_gap_candidates where source_id = p_source and status = 'review'));
end $$;
revoke all on function public.track_staging_summary(uuid) from public, anon;
grant execute on function public.track_staging_summary(uuid) to authenticated;
