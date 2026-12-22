-- Phase 6b-lanjutan: integrasi data jalur rel OSM (Jawa & Sumatra) lewat STAGING -> validasi -> promosi.
-- ADITIF: hanya CREATE TABLE / ADD COLUMN IF NOT EXISTS / CREATE OR REPLACE FUNCTION. Tanpa DROP, tanpa perubahan data lama.
-- Prinsip: seluruh data sumber disimpan di staging; hanya baris operating yang lolos validasi boleh dipromosikan ke railway_tracks;
-- railway_tracks.is_routable default FALSE dan hanya TRUE untuk segmen berstatus `validated`.

-- ---------------------------------------------------------------------------
-- 1. Batas wilayah acuan (referensi publik) -- isi pada migrasi berikutnya
-- ---------------------------------------------------------------------------
create table public.railway_region_boundaries (
  id         uuid primary key default gen_random_uuid(),
  province   text not null unique,
  region     text not null check (region in ('Jawa', 'Sumatra')),
  geom       extensions.geometry(MultiPolygon, 4326) not null,
  source     text not null,
  created_at timestamptz not null default now()
);
create index railway_region_boundaries_geom_idx on public.railway_region_boundaries using gist (geom);
alter table public.railway_region_boundaries enable row level security;
create policy railway_region_boundaries_select on public.railway_region_boundaries for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- 2. Staging jalur
-- ---------------------------------------------------------------------------
create table public.railway_track_staging (
  id              uuid primary key default gen_random_uuid(),
  source_id       uuid not null references public.geographic_data_sources (id),
  batch_id        uuid references public.geographic_import_batches (id) on delete set null,
  osm_id          bigint not null,
  raw_properties  jsonb not null,
  geom            extensions.geometry(LineString, 4326) not null,
  content_hash    text not null,
  -- atribut ternormalisasi
  railway_class   text not null,
  railway_group   text not null check (railway_group in ('operating', 'inactive', 'other')),
  name            text,
  usage           text,
  service         text,
  gauge_raw       text,
  gauge_mm        integer[] not null default '{}',
  gauge_status    text not null check (gauge_status in ('known', 'unknown', 'mixed', 'nonstandard')),
  network         text not null check (network in ('conventional_1067', 'standard_1435', 'narrow_other', 'unknown')),
  electrified     text,
  operator        text,
  operator_canonical text,
  max_speed_kmh   integer,
  bridge          boolean not null default false,
  tunnel          text,
  length_m        double precision not null,
  region          text check (region in ('Jawa', 'Sumatra')),
  region_status   text not null default 'pending' check (region_status in ('pending', 'inside', 'near', 'crossing', 'unknown')),
  infra_class     text not null check (infra_class in
                    ('main', 'branch', 'crossover', 'siding', 'yard', 'industrial', 'tourist', 'high_speed', 'light_rail', 'other')),
  -- duplikat geometri: canonical = osm_id terkecil; alias tetap disimpan lengkap
  geom_key        text,
  canonical_osm_id bigint,
  -- konektivitas (simpul koordinat bersama, BUKAN kedekatan)
  component_id    integer,
  component_size  integer,
  -- validasi & routability
  validation_status text not null default 'pending' check (validation_status in ('pending', 'valid', 'warning', 'rejected')),
  issues          text[] not null default '{}',
  routing_status  text not null default 'not_evaluated'
                  check (routing_status in ('not_evaluated', 'candidate', 'validated', 'needs_review', 'excluded')),
  routing_reasons text[] not null default '{}',
  review_status   text not null default 'none' check (review_status in ('none', 'approved', 'excluded')),
  review_note     text,
  reviewed_by     uuid references auth.users (id) on delete set null,
  reviewed_at     timestamptz,
  promoted_at     timestamptz,
  promoted_track_id uuid references public.railway_tracks (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (source_id, osm_id)
);
create index railway_track_staging_geom_idx on public.railway_track_staging using gist (geom);
create index railway_track_staging_batch_idx on public.railway_track_staging (batch_id);
create index railway_track_staging_group_idx on public.railway_track_staging (source_id, railway_group, validation_status);
create index railway_track_staging_routing_idx on public.railway_track_staging (source_id, routing_status);
create index railway_track_staging_geomkey_idx on public.railway_track_staging (source_id, geom_key);
create index railway_track_staging_osm_idx on public.railway_track_staging (osm_id);
create index railway_track_staging_promoted_idx on public.railway_track_staging (promoted_track_id);
create index railway_track_staging_reviewed_by_idx on public.railway_track_staging (reviewed_by);
create trigger railway_track_staging_updated before update on public.railway_track_staging
  for each row execute function private.set_updated_at();

-- Progres impor per potongan (idempoten: PK batch+nomor potongan)
create table public.railway_track_import_chunks (
  batch_id   uuid not null references public.geographic_import_batches (id) on delete cascade,
  chunk_no   integer not null check (chunk_no >= 0),
  status     text not null check (status in ('done', 'failed')),
  received   integer not null default 0,
  inserted   integer not null default 0,
  updated    integer not null default 0,
  unchanged  integer not null default 0,
  rejected   integer not null default 0,
  detail     jsonb not null default '[]'::jsonb,
  error      text,
  updated_at timestamptz not null default now(),
  primary key (batch_id, chunk_no)
);

-- ---------------------------------------------------------------------------
-- 3. Perluasan railway_tracks (aditif; semua kolom baru nullable/berdefault)
-- ---------------------------------------------------------------------------
alter table public.railway_tracks
  add column if not exists is_routable boolean not null default false,
  add column if not exists infra_class text,
  add column if not exists railway_class text,
  add column if not exists network text,
  add column if not exists name text,
  add column if not exists usage text,
  add column if not exists service text,
  add column if not exists gauge_mm integer[],
  add column if not exists gauge_status text,
  add column if not exists electrified text,
  add column if not exists operator text,
  add column if not exists max_speed_kmh integer,
  add column if not exists bridge boolean,
  add column if not exists tunnel text,
  add column if not exists length_m double precision,
  add column if not exists region text,
  add column if not exists component_id integer,
  add column if not exists source_attributes jsonb,
  add column if not exists staging_id uuid references public.railway_track_staging (id) on delete set null;
create index if not exists railway_tracks_routable_idx on public.railway_tracks using gist (geom) where is_routable;
create index if not exists railway_tracks_network_idx on public.railway_tracks (network, infra_class);
create index if not exists railway_tracks_staging_idx on public.railway_tracks (staging_id);

-- ---------------------------------------------------------------------------
-- 4. RLS: staging & progres hanya Admin
-- ---------------------------------------------------------------------------
alter table public.railway_track_staging enable row level security;
alter table public.railway_track_import_chunks enable row level security;
create policy railway_track_staging_admin_select on public.railway_track_staging for select to authenticated using ((select private.is_admin()));
create policy railway_track_staging_admin_insert on public.railway_track_staging for insert to authenticated with check ((select private.is_admin()));
create policy railway_track_staging_admin_update on public.railway_track_staging for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy railway_track_import_chunks_admin_select on public.railway_track_import_chunks for select to authenticated using ((select private.is_admin()));
create policy railway_track_import_chunks_admin_insert on public.railway_track_import_chunks for insert to authenticated with check ((select private.is_admin()));
create policy railway_track_import_chunks_admin_update on public.railway_track_import_chunks for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
revoke all on public.railway_track_staging, public.railway_track_import_chunks from anon;

-- ---------------------------------------------------------------------------
-- 5. Fungsi normalisasi (murni)
-- ---------------------------------------------------------------------------
create function private.track_gauge_mm(p text) returns integer[]
language sql immutable parallel safe set search_path = '' as $$
  select coalesce(array(
    select distinct x::int from regexp_split_to_table(coalesce(p, ''), '\s*;\s*') as x where x ~ '^\d{3,4}$' order by 1
  ), '{}'::int[]);
$$;

create function private.track_operator_canonical(p text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select case
    when p is null or btrim(p) = '' then null
    when p ~* 'kereta cepat' then 'Kereta Cepat Indonesia China'
    when p ~* '(^|[^a-z])(kai commuter|kci)([^a-z]|$)' and p ~* 'kereta api indonesia' then 'KAI; KAI Commuter'
    when p ~* '(^|[^a-z])(kai commuter|kci)([^a-z]|$)' then 'KAI Commuter'
    when p ~* 'lrt jabodebek' then 'KAI LRT Jabodebek'
    when p ~* 'lrt jakarta' then 'LRT Jakarta'
    when p ~* 'mrt jakarta' then 'MRT Jakarta'
    when p ~* 'kai bandara' then 'KAI Bandara'
    when p ~* 'logistik' then 'KAI Logistik'
    when p ~* '(kereta api indonesia|^pt\.? ?kai|^kai$|(^|[^a-z])kai([^a-z]|$))' then 'KAI'
    else btrim(p)
  end;
$$;

-- Klasifikasi infrastruktur: terpisah per jenis; TIDAK ada asumsi dari operating/gauge/usage/service saja.
create function private.track_infra_class(p_railway text, p_usage text, p_service text, p_gauge integer[], p_operator text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when p_railway in ('light_rail', 'subway', 'tram', 'monorail') then 'light_rail'
    when p_operator ~* 'lrt|mrt' and p_railway = 'rail' and p_gauge && array[1435] then 'light_rail'
    when p_operator ~* 'kereta cepat' then 'high_speed'
    when p_service in ('siding', 'spur') then 'siding'
    when p_service in ('yard', 'depot') then 'yard'
    when p_service = 'crossover' and coalesce(p_usage, '') in ('', 'main', 'branch') then 'crossover'
    when p_usage = 'industrial' then 'industrial'
    when p_usage = 'tourism' then 'tourist'
    when p_service is not null then 'other'
    when p_usage = 'main' then 'main'
    when p_usage = 'branch' then 'branch'
    else 'other'
  end;
$$;

create function private.track_network(p_gauge integer[], p_status text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select case
    when p_status = 'unknown' then 'unknown'
    when p_gauge = array[1067] then 'conventional_1067'
    when p_gauge = array[1435] then 'standard_1435'
    when cardinality(p_gauge) = 1 then 'narrow_other'
    else 'unknown'   -- gauge ganda/campuran: tidak otomatis masuk jaringan mana pun
  end;
$$;

-- Region dari GEOMETRI (poligon provinsi), bukan label sumber. Pembagian panjang planar per wilayah.
create function private.track_region(p_geom extensions.geometry)
returns table (region text, region_status text)
language plpgsql stable security invoker set search_path = '' as $$
declare j double precision := 0; s double precision := 0; tl double precision; dj boolean; ds boolean;
begin
  tl := nullif(extensions.st_length(p_geom), 0);
  if tl is null then return query select null::text, 'unknown'::text; return; end if;
  select coalesce(sum(case when b.region = 'Jawa' then extensions.st_length(extensions.st_intersection(p_geom, b.geom)) end), 0),
         coalesce(sum(case when b.region = 'Sumatra' then extensions.st_length(extensions.st_intersection(p_geom, b.geom)) end), 0)
    into j, s
  from public.railway_region_boundaries b where extensions.st_intersects(b.geom, p_geom);
  j := j / tl; s := s / tl;
  if j > 0.02 and s > 0.02 then return query select (case when j >= s then 'Jawa' else 'Sumatra' end)::text, 'crossing'::text; return; end if;
  if j >= 0.5 then return query select 'Jawa'::text, 'inside'::text; return; end if;
  if s >= 0.5 then return query select 'Sumatra'::text, 'inside'::text; return; end if;
  -- garis pantai sumber berbeda: toleransi ~2 km, hanya bila tepat satu wilayah yang dekat
  select exists (select 1 from public.railway_region_boundaries b where b.region = 'Jawa' and extensions.st_dwithin(b.geom, p_geom, 0.02)) into dj;
  select exists (select 1 from public.railway_region_boundaries b where b.region = 'Sumatra' and extensions.st_dwithin(b.geom, p_geom, 0.02)) into ds;
  if dj and not ds then return query select 'Jawa'::text, 'near'::text; return; end if;
  if ds and not dj then return query select 'Sumatra'::text, 'near'::text; return; end if;
  return query select null::text, 'unknown'::text;
end $$;

-- Satu fitur mentah -> baris staging ternormalisasi + masalah validasi.
create function private.track_normalize(p_feature jsonb)
returns table (
  osm_id bigint, geom extensions.geometry, railway_class text, railway_group text, name text, usage text, service text,
  gauge_raw text, gauge_mm integer[], gauge_status text, network text, electrified text, operator text, operator_canonical text,
  max_speed_kmh integer, bridge boolean, tunnel text, length_m double precision, infra_class text, geom_key text,
  issues text[], validation_status text, reject_reason text
)
language plpgsql stable security invoker set search_path = '' as $$
declare
  pr jsonb := coalesce(p_feature -> 'properties', '{}'::jsonb);
  g extensions.geometry; id bigint; v_issues text[] := '{}'; v_status text := 'valid'; v_reject text;
  gm int[]; gs text; ms int; mx text; v_group text; v_rw text; seg_max double precision; ln double precision;
begin
  begin
    id := nullif(pr ->> 'osm_id', '')::bigint;
  exception when others then id := null; end;
  if id is null then
    return query select null::bigint, null::extensions.geometry, null::text, null::text, null::text, null::text, null::text, null::text,
      null::int[], null::text, null::text, null::text, null::text, null::text, null::int, null::boolean, null::text, null::float8, null::text, null::text,
      '{}'::text[], 'rejected'::text, 'OSM_ID_INVALID'::text;
    return;
  end if;
  begin
    g := extensions.st_setsrid(extensions.st_geomfromgeojson((p_feature -> 'geometry')::text), 4326);
  exception when others then g := null; end;
  if g is null or extensions.geometrytype(g) <> 'LINESTRING' or extensions.st_isempty(g) or extensions.st_npoints(g) < 2 then
    return query select id, null::extensions.geometry, null::text, null::text, null::text, null::text, null::text, null::text,
      null::int[], null::text, null::text, null::text, null::text, null::text, null::int, null::boolean, null::text, null::float8, null::text, null::text,
      '{}'::text[], 'rejected'::text, 'GEOMETRY_INVALID'::text;
    return;
  end if;
  v_rw := coalesce(nullif(btrim(pr ->> 'railway'), ''), 'unknown');
  v_group := case when pr ->> 'railway_group' in ('operating', 'inactive', 'other') then pr ->> 'railway_group' else 'other' end;
  gm := private.track_gauge_mm(pr ->> 'gauge');
  gs := case when cardinality(gm) = 0 then 'unknown' when cardinality(gm) > 1 then 'mixed'
             when gm[1] in (1067, 1435) then 'known' else 'nonstandard' end;
  if gs = 'unknown' then v_issues := array_append(v_issues, 'GAUGE_UNKNOWN'); end if;
  if gs = 'mixed' then v_issues := array_append(v_issues, 'GAUGE_MIXED'); end if;
  mx := nullif(btrim(pr ->> 'maxspeed'), '');
  ms := case when mx ~ '^\d{1,3}$' then mx::int else null end;
  if mx is not null and ms is null then v_issues := array_append(v_issues, 'MAXSPEED_NONNUMERIC'); end if;
  ln := extensions.st_length(g::extensions.geography);
  select max(extensions.st_distance(extensions.st_pointn(g, i)::extensions.geography, extensions.st_pointn(g, i + 1)::extensions.geography))
    into seg_max from generate_series(1, extensions.st_npoints(g) - 1) i;
  if seg_max > 5000 then
    v_issues := array_append(v_issues, 'IMPOSSIBLE_SEGMENT'); v_status := 'rejected'; v_reject := 'IMPOSSIBLE_SEGMENT';
  elsif v_rw = 'no' then
    v_issues := array_append(v_issues, 'RAILWAY_NO'); v_status := 'rejected'; v_reject := 'RAILWAY_NO';
  elsif not extensions.st_isvalid(g) then
    v_issues := array_append(v_issues, 'GEOMETRY_NOT_SIMPLE'); v_status := 'warning';
  end if;
  if ln < 2 then v_issues := array_append(v_issues, 'TINY_SEGMENT'); if v_status = 'valid' then v_status := 'warning'; end if; end if;
  if extensions.st_isclosed(g) and extensions.st_npoints(g) > 3 then
    v_issues := array_append(v_issues, 'CLOSED_RING'); if v_status = 'valid' then v_status := 'warning'; end if;
  end if;
  if gs in ('unknown', 'mixed') and v_status = 'valid' then v_status := 'warning'; end if;
  if v_group = 'other' and v_status = 'valid' then v_status := 'warning'; end if;
  return query select
    id, g, v_rw, v_group, nullif(btrim(pr ->> 'name'), ''), nullif(btrim(pr ->> 'usage'), ''), nullif(btrim(pr ->> 'service'), ''),
    nullif(btrim(pr ->> 'gauge'), ''), gm, gs, private.track_network(gm, gs), nullif(btrim(pr ->> 'electrified'), ''),
    nullif(btrim(pr ->> 'operator'), ''), private.track_operator_canonical(pr ->> 'operator'), ms,
    lower(coalesce(pr ->> 'bridge', '')) in ('yes', 'viaduct', 'true', '1'), nullif(btrim(pr ->> 'tunnel'), ''), ln,
    private.track_infra_class(v_rw, nullif(btrim(pr ->> 'usage'), ''), nullif(btrim(pr ->> 'service'), ''), gm, pr ->> 'operator'),
    md5(least(extensions.st_astext(g), extensions.st_astext(extensions.st_reverse(g)))),
    v_issues, v_status, v_reject;
end $$;
