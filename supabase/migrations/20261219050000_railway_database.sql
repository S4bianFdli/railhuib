-- Phase 4a: database sarana (lokomotif, kereta/rolling stock, livery, formasi rangkaian).
-- Prinsip: tidak ada data karangan; status operasional hanya boleh diisi bila ada sumber; formasi wajib bersumber.
-- Foto utama/tambahan menyusul bersama modul galeri (Phase 8); tidak ada FK foto sekarang.
-- Riwayat perubahan memakai pemicu generik private.log_geo_change() (tabel geographic_change_history + audit_logs).

create sequence private.locomotive_seq;
create sequence private.livery_seq;
create sequence private.rolling_stock_seq;
create sequence private.formation_seq;

create function private.next_public_id(p_prefix text, p_seq regclass)
returns text language sql security definer set search_path = '' as $$
  select p_prefix || '-' || lpad(nextval(p_seq)::text, 4, '0');
$$;
revoke all on function private.next_public_id(text, regclass) from public, anon;
grant execute on function private.next_public_id(text, regclass) to authenticated;

create function private.norm_number(p text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(upper(btrim(p)), '[\s\-]+', '', 'g');
$$;

-- Livery
create table public.liveries (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique default private.next_public_id('LIV', 'private.livery_seq'),
  name text not null check (char_length(name) between 2 and 120),
  description text check (char_length(description) <= 2000),
  period_start smallint check (period_start between 1825 and 2100),
  period_end smallint check (period_end between 1825 and 2100),
  source_reference text check (char_length(source_reference) <= 500),
  verification_status public.verification_status not null default 'unverified',
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint liveries_period_order check (period_end is null or period_start is null or period_end >= period_start)
);
create unique index liveries_name_key on public.liveries (lower(btrim(name)));
create index liveries_created_by_idx on public.liveries (created_by);

-- Lokomotif
create table public.locomotives (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique default private.next_public_id('LOC', 'private.locomotive_seq'),
  loco_number text not null check (char_length(loco_number) between 2 and 40),
  number_normalized text generated always as (private.norm_number(loco_number)) stored,
  class text check (char_length(class) <= 40),
  loco_type text not null default 'unknown'
    check (loco_type in ('diesel_electric', 'diesel_hydraulic', 'electric', 'steam', 'other', 'unknown')),
  manufacturer text check (char_length(manufacturer) <= 120),
  build_year smallint check (build_year between 1825 and 2100),
  depot text check (char_length(depot) <= 120),
  operational_status text
    check (operational_status in ('active', 'stored', 'under_repair', 'withdrawn', 'preserved')),
  livery_id uuid references public.liveries (id) on delete set null,
  notes text check (char_length(notes) <= 4000),
  source_reference text check (char_length(source_reference) <= 500),
  verification_status public.verification_status not null default 'unverified',
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint locomotives_status_needs_source check (operational_status is null or source_reference is not null)
);
create unique index locomotives_number_key on public.locomotives (number_normalized);
create index locomotives_class_idx on public.locomotives (class);
create index locomotives_livery_idx on public.locomotives (livery_id);
create index locomotives_created_by_idx on public.locomotives (created_by);

-- Kereta / sarana (bukan lokomotif)
create table public.rolling_stock_units (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique default private.next_public_id('RS', 'private.rolling_stock_seq'),
  category text not null
    check (category in ('passenger', 'dining', 'generator', 'baggage', 'freight', 'inspection', 'special')),
  unit_number text not null check (char_length(unit_number) between 2 and 40),
  number_normalized text generated always as (private.norm_number(unit_number)) stored,
  class text check (char_length(class) <= 40),
  manufacturer text check (char_length(manufacturer) <= 120),
  build_year smallint check (build_year between 1825 and 2100),
  operational_status text
    check (operational_status in ('active', 'stored', 'under_repair', 'withdrawn', 'preserved')),
  livery_id uuid references public.liveries (id) on delete set null,
  notes text check (char_length(notes) <= 4000),
  source_reference text check (char_length(source_reference) <= 500),
  verification_status public.verification_status not null default 'unverified',
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rolling_stock_status_needs_source check (operational_status is null or source_reference is not null)
);
create unique index rolling_stock_number_key on public.rolling_stock_units (category, number_normalized);
create index rolling_stock_livery_idx on public.rolling_stock_units (livery_id);
create index rolling_stock_created_by_idx on public.rolling_stock_units (created_by);

-- Formasi rangkaian: wajib bersumber (bukan formasi aktual tanpa data pendukung)
create table public.train_formations (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique default private.next_public_id('FRM', 'private.formation_seq'),
  name text not null check (char_length(name) between 2 and 120),
  service_name text check (char_length(service_name) <= 120),
  locomotive_id uuid references public.locomotives (id) on delete set null,
  valid_from date,
  valid_until date,
  source_reference text not null check (char_length(source_reference) between 2 and 500),
  verification_status public.verification_status not null default 'unverified',
  notes text check (char_length(notes) <= 4000),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint formations_validity_order check (valid_until is null or valid_from is null or valid_until >= valid_from)
);
create index train_formations_loco_idx on public.train_formations (locomotive_id);
create index train_formations_created_by_idx on public.train_formations (created_by);

create table public.train_formation_units (
  formation_id uuid not null references public.train_formations (id) on delete cascade,
  position smallint not null check (position between 1 and 60),
  rolling_stock_id uuid not null references public.rolling_stock_units (id) on delete restrict,
  primary key (formation_id, position),
  unique (formation_id, rolling_stock_id)
);
create index train_formation_units_stock_idx on public.train_formation_units (rolling_stock_id);

-- Mengganti seluruh urutan sarana sebuah formasi secara atomik. p_units: [{"position":1,"rolling_stock_id":"<uuid>"}]
create function public.set_formation_units(p_formation uuid, p_units jsonb)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare n int;
begin
  if jsonb_typeof(p_units) is distinct from 'array' then raise exception 'p_units harus array'; end if;
  if jsonb_array_length(p_units) > 60 then raise exception 'Maksimal 60 sarana per formasi'; end if;
  if not exists (select 1 from public.train_formations where id = p_formation) then
    raise exception 'Formasi tidak ditemukan' using errcode = 'P0002';
  end if;
  delete from public.train_formation_units where formation_id = p_formation;
  insert into public.train_formation_units (formation_id, position, rolling_stock_id)
  select p_formation, (x ->> 'position')::smallint, (x ->> 'rolling_stock_id')::uuid
  from jsonb_array_elements(p_units) as t(x);
  get diagnostics n = row_count;
  update public.train_formations set updated_at = now() where id = p_formation;
  return n;
end;
$$;
revoke all on function public.set_formation_units(uuid, jsonb) from public, anon;
grant execute on function public.set_formation_units(uuid, jsonb) to authenticated;

-- Pemicu riwayat + updated_at
do $$
declare t text;
begin
  foreach t in array array['liveries', 'locomotives', 'rolling_stock_units', 'train_formations']
  loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.log_geo_change()', t || '_log', t);
    execute format('create trigger %I before update on public.%I for each row execute function private.set_updated_at()', t || '_updated', t);
  end loop;
end $$;

-- RLS + grants: baca publik, tulis Admin (kontributor mengusulkan lewat Information Inbox pada fase berikutnya)
do $$
declare t text;
begin
  foreach t in array array['liveries', 'locomotives', 'rolling_stock_units', 'train_formations', 'train_formation_units']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to anon, authenticated using (true)', t || '_select_all', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select private.is_admin()))', t || '_insert_admin', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()))', t || '_update_admin', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select private.is_admin()))', t || '_delete_admin', t);
  end loop;
end $$;
