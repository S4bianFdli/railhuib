-- RailHub — Phase 3a Geographic Foundation
-- Skema stasiun, jalur rel, node, konektivitas jaringan, sumber data, riwayat perubahan.
-- TIDAK ada data stasiun/koordinat/geometri di sini: semuanya harus diimpor dari
-- sumber nyata (mis. OSM) dan dicatat sumbernya. Jangan mengarang data geografis.

create extension if not exists pg_trgm with schema extensions;

create type public.verification_status as enum
  ('unverified', 'community_assessed', 'verified', 'unresolved');
create type public.geometry_status as enum
  ('complete', 'incomplete', 'unresolved');

-- ---------------------------------------------------------------------------
-- Sumber data & batch impor (lisensi dan atribusi wajib tercatat)
-- ---------------------------------------------------------------------------
create table public.geographic_data_sources (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  url         text,
  license     text,
  attribution text,
  notes       text,
  created_at  timestamptz not null default now()
);

create table public.geographic_import_batches (
  id           uuid primary key default gen_random_uuid(),
  source_id    uuid not null references public.geographic_data_sources (id),
  status       text not null default 'pending'
               check (status in ('pending', 'processing', 'completed', 'failed')),
  file_name    text,
  stats        jsonb not null default '{}'::jsonb,
  error        text,
  created_by   uuid default auth.uid() references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  completed_at timestamptz
);
create index geographic_import_batches_source_idx on public.geographic_import_batches (source_id);
create index geographic_import_batches_created_by_idx on public.geographic_import_batches (created_by);

insert into public.geographic_data_sources (name, url, license, attribution, notes)
values ('OpenStreetMap', 'https://www.openstreetmap.org', 'ODbL 1.0',
        '© OpenStreetMap contributors',
        'Basemap dan sumber kandidat data stasiun/jalur. Kelengkapan data OSM untuk Indonesia TIDAK dijamin; wajib diverifikasi.');

-- ---------------------------------------------------------------------------
-- ID publik stabil untuk stasiun: STA-0001, STA-0002, ...
-- ---------------------------------------------------------------------------
create sequence private.railway_station_seq;

create function private.next_station_public_id()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  n bigint := nextval('private.railway_station_seq');
begin
  return 'STA-' || lpad(n::text, greatest(4, length(n::text)), '0');
end;
$$;
revoke all on function private.next_station_public_id() from public, anon;
grant execute on function private.next_station_public_id() to authenticated;

-- ---------------------------------------------------------------------------
-- Stasiun
-- ---------------------------------------------------------------------------
create table public.railway_stations (
  id               uuid primary key default gen_random_uuid(),
  public_id        text not null unique default private.next_station_public_id(),
  name             text not null check (char_length(name) between 2 and 120),
  name_normalized  text generated always as
                   (regexp_replace(lower(btrim(name)), '^(stasiun|halte)\s+', '')) stored,
  alt_names        text[] not null default '{}',
  code             text check (code ~ '^[A-Z0-9]{2,6}$'),
  geom             extensions.geometry(Point, 4326),  -- NULL = koordinat belum diketahui (jangan diisi tebakan)
  daop_divre       text,
  province         text,
  status           text,
  osm_element_type text check (osm_element_type in ('node', 'way', 'relation')),
  osm_element_id   bigint,
  source_id        uuid references public.geographic_data_sources (id) on delete set null,
  source_reference text,
  verification_status public.verification_status not null default 'unverified',
  created_by       uuid default auth.uid() references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint stations_coords_in_indonesia check (
    geom is null or (
      extensions.st_y(geom) between -11.5 and 6.5
      and extensions.st_x(geom) between 94.5 and 141.5
    )
  ),
  constraint stations_osm_pair check ((osm_element_type is null) = (osm_element_id is null))
);
create unique index railway_stations_code_key on public.railway_stations (code) where code is not null;
create unique index railway_stations_osm_key
  on public.railway_stations (osm_element_type, osm_element_id) where osm_element_id is not null;
create index railway_stations_geom_idx on public.railway_stations using gist (geom);
create index railway_stations_name_norm_idx on public.railway_stations (name_normalized);
create index railway_stations_name_trgm_idx on public.railway_stations using gin (name extensions.gin_trgm_ops);
create index railway_stations_source_idx on public.railway_stations (source_id);
create index railway_stations_created_by_idx on public.railway_stations (created_by);

-- ---------------------------------------------------------------------------
-- Node jaringan (percabangan, persimpangan, ujung jalur)
-- ---------------------------------------------------------------------------
create table public.railway_track_nodes (
  id          uuid primary key default gen_random_uuid(),
  geom        extensions.geometry(Point, 4326) not null,
  node_type   text not null default 'unknown'
              check (node_type in ('station', 'junction', 'crossing', 'terminus', 'unknown')),
  station_id  uuid references public.railway_stations (id) on delete set null,
  osm_node_id bigint unique,
  source_id   uuid references public.geographic_data_sources (id) on delete set null,
  source_reference text,
  verification_status public.verification_status not null default 'unverified',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint nodes_coords_in_indonesia check (
    extensions.st_y(geom) between -11.5 and 6.5 and extensions.st_x(geom) between 94.5 and 141.5
  )
);
create index railway_track_nodes_geom_idx on public.railway_track_nodes using gist (geom);
create index railway_track_nodes_station_idx on public.railway_track_nodes (station_id);
create index railway_track_nodes_source_idx on public.railway_track_nodes (source_id);

-- ---------------------------------------------------------------------------
-- Geometri jalur rel (HANYA geometri; topologi ada di railway_network_connections)
-- ---------------------------------------------------------------------------
create table public.railway_tracks (
  id              uuid primary key default gen_random_uuid(),
  geom            extensions.geometry(MultiLineString, 4326) not null,
  start_node_id   uuid references public.railway_track_nodes (id) on delete set null,
  end_node_id     uuid references public.railway_track_nodes (id) on delete set null,
  from_station_id uuid references public.railway_stations (id) on delete set null,
  to_station_id   uuid references public.railway_stations (id) on delete set null,
  track_type      text not null default 'unknown'
                  check (track_type in ('single', 'double', 'multiple', 'siding', 'unknown')),
  direction       text,
  operational_status text,  -- hanya diisi bila ada sumber valid
  geometry_status public.geometry_status not null default 'complete',
  osm_way_ids     bigint[] not null default '{}',
  source_id       uuid references public.geographic_data_sources (id) on delete set null,
  source_reference text,
  verification_status public.verification_status not null default 'unverified',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint tracks_in_indonesia check (
    extensions.st_within(geom, extensions.st_makeenvelope(94.5, -11.5, 141.5, 6.5, 4326))
  )
);
create index railway_tracks_geom_idx on public.railway_tracks using gist (geom);
create index railway_tracks_start_node_idx on public.railway_tracks (start_node_id);
create index railway_tracks_end_node_idx on public.railway_tracks (end_node_id);
create index railway_tracks_from_station_idx on public.railway_tracks (from_station_id);
create index railway_tracks_to_station_idx on public.railway_tracks (to_station_id);
create index railway_tracks_source_idx on public.railway_tracks (source_id);

-- ---------------------------------------------------------------------------
-- Konektivitas antarstasiun (graph). Berbeda dari geometri dan jadwal.
-- track_id NULL berarti hubungan diketahui tetapi geometri belum ada -> 'unresolved'.
-- ---------------------------------------------------------------------------
create table public.railway_network_connections (
  id              uuid primary key default gen_random_uuid(),
  from_station_id uuid not null references public.railway_stations (id) on delete cascade,
  to_station_id   uuid not null references public.railway_stations (id) on delete cascade,
  track_id        uuid references public.railway_tracks (id) on delete set null,
  line_type       text not null default 'unknown'
                  check (line_type in ('single', 'double', 'multiple', 'unknown')),
  geometry_status public.geometry_status not null default 'unresolved',
  source_id       uuid references public.geographic_data_sources (id) on delete set null,
  source_reference text,
  verification_status public.verification_status not null default 'unverified',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint connections_no_self_loop check (from_station_id <> to_station_id),
  constraint connections_geometry_consistent check (
    track_id is not null or geometry_status = 'unresolved'
  )
);
create unique index railway_network_connections_edge_key
  on public.railway_network_connections (from_station_id, to_station_id, track_id) nulls not distinct;
create index railway_network_connections_to_idx on public.railway_network_connections (to_station_id);
create index railway_network_connections_track_idx on public.railway_network_connections (track_id);
create index railway_network_connections_source_idx on public.railway_network_connections (source_id);

-- ---------------------------------------------------------------------------
-- Riwayat perubahan geografis
-- ---------------------------------------------------------------------------
create table public.geographic_change_history (
  id          bigint generated always as identity primary key,
  entity_type text not null,
  entity_id   uuid not null,
  action      text not null check (action in ('insert', 'update', 'delete')),
  before_data jsonb,
  after_data  jsonb,
  changed_by  uuid references auth.users (id) on delete set null,
  reason      text,
  created_at  timestamptz not null default now()
);
create index geographic_change_history_entity_idx
  on public.geographic_change_history (entity_type, entity_id, created_at desc);
create index geographic_change_history_changed_by_idx on public.geographic_change_history (changed_by);

create function private.log_geo_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  b jsonb;
  a jsonb;
  eid uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then b := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then a := to_jsonb(new); end if;

  -- Geometri jalur besar: simpan hash saja pada riwayat.
  if tg_table_name = 'railway_tracks' then
    if b is not null then b := (b - 'geom') || jsonb_build_object('geom_md5', md5(old.geom::text)); end if;
    if a is not null then a := (a - 'geom') || jsonb_build_object('geom_md5', md5(new.geom::text)); end if;
  end if;

  -- Abaikan update tanpa perubahan nyata (selain updated_at).
  if tg_op = 'UPDATE' and (b - 'updated_at') = (a - 'updated_at') then
    return null;
  end if;

  eid := coalesce((a ->> 'id')::uuid, (b ->> 'id')::uuid);

  insert into public.geographic_change_history (entity_type, entity_id, action, before_data, after_data, changed_by)
  values (tg_table_name, eid, lower(tg_op), b, a, (select auth.uid()));

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data)
  values ((select auth.uid()), tg_table_name || '.' || lower(tg_op), tg_table_name, eid::text, b, a);

  return null;
end;
$$;
revoke all on function private.log_geo_change() from public, anon, authenticated;

create trigger railway_stations_log after insert or update or delete on public.railway_stations
  for each row execute function private.log_geo_change();
create trigger railway_tracks_log after insert or update or delete on public.railway_tracks
  for each row execute function private.log_geo_change();
create trigger railway_track_nodes_log after insert or update or delete on public.railway_track_nodes
  for each row execute function private.log_geo_change();
create trigger railway_network_connections_log after insert or update or delete on public.railway_network_connections
  for each row execute function private.log_geo_change();

create trigger railway_stations_updated before update on public.railway_stations
  for each row execute function private.set_updated_at();
create trigger railway_tracks_updated before update on public.railway_tracks
  for each row execute function private.set_updated_at();
create trigger railway_track_nodes_updated before update on public.railway_track_nodes
  for each row execute function private.set_updated_at();
create trigger railway_network_connections_updated before update on public.railway_network_connections
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- View publik (latitude/longitude eksplisit) + pencari kemungkinan duplikat
-- ---------------------------------------------------------------------------
create view public.railway_stations_public with (security_invoker = true) as
select
  id, public_id, name, alt_names, code,
  extensions.st_y(geom) as latitude,
  extensions.st_x(geom) as longitude,
  daop_divre, province, status,
  osm_element_type, osm_element_id,
  source_id, source_reference, verification_status,
  created_at, updated_at
from public.railway_stations;

create function public.find_possible_duplicate_stations(
  p_name text,
  p_longitude double precision default null,
  p_latitude double precision default null,
  p_radius_m double precision default 300
)
returns table (id uuid, public_id text, name text, reason text, distance_m double precision)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select
      regexp_replace(lower(btrim(p_name)), '^(stasiun|halte)\s+', '') as nn,
      case when p_longitude is not null and p_latitude is not null
           then extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)
      end as pt
  )
  select
    s.id, s.public_id, s.name,
    case when s.name_normalized = q.nn then 'nama_sama' else 'lokasi_berdekatan' end,
    case when q.pt is not null and s.geom is not null
         then extensions.st_distance(s.geom::extensions.geography, q.pt::extensions.geography)
    end
  from public.railway_stations s, q
  where s.name_normalized = q.nn
     or (q.pt is not null and s.geom is not null
         and extensions.st_dwithin(s.geom::extensions.geography, q.pt::extensions.geography, p_radius_m))
  order by 5 nulls last
  limit 20;
$$;
revoke all on function public.find_possible_duplicate_stations(text, double precision, double precision, double precision)
  from public, anon;
grant execute on function public.find_possible_duplicate_stations(text, double precision, double precision, double precision)
  to authenticated;

-- ---------------------------------------------------------------------------
-- RLS: baca publik, tulis hanya admin
-- ---------------------------------------------------------------------------
alter table public.geographic_data_sources    enable row level security;
alter table public.geographic_import_batches  enable row level security;
alter table public.railway_stations           enable row level security;
alter table public.railway_track_nodes        enable row level security;
alter table public.railway_tracks             enable row level security;
alter table public.railway_network_connections enable row level security;
alter table public.geographic_change_history  enable row level security;

do $$
declare t text;
begin
  foreach t in array array['geographic_data_sources', 'railway_stations', 'railway_track_nodes',
                           'railway_tracks', 'railway_network_connections']
  loop
    execute format('create policy %I on public.%I for select to anon, authenticated using (true)', t || '_select_all', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select private.is_admin()))', t || '_insert_admin', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()))', t || '_update_admin', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select private.is_admin()))', t || '_delete_admin', t);
  end loop;
end $$;

create policy geographic_import_batches_select_admin on public.geographic_import_batches
  for select to authenticated using ((select private.is_admin()));
create policy geographic_import_batches_insert_admin on public.geographic_import_batches
  for insert to authenticated with check ((select private.is_admin()));
create policy geographic_import_batches_update_admin on public.geographic_import_batches
  for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy geographic_change_history_select_admin on public.geographic_change_history
  for select to authenticated using ((select private.is_admin()));

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on public.geographic_data_sources, public.geographic_import_batches,
  public.railway_stations, public.railway_track_nodes, public.railway_tracks,
  public.railway_network_connections, public.geographic_change_history,
  public.railway_stations_public
  from anon, authenticated;

grant select on public.geographic_data_sources, public.railway_stations, public.railway_track_nodes,
  public.railway_tracks, public.railway_network_connections, public.railway_stations_public
  to anon, authenticated;

grant insert, update, delete on public.geographic_data_sources, public.railway_stations,
  public.railway_track_nodes, public.railway_tracks, public.railway_network_connections
  to authenticated;

grant select, insert, update on public.geographic_import_batches to authenticated;
grant select on public.geographic_change_history to authenticated;
