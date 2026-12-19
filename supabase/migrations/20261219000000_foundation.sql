-- RailHub — Phase 2 Foundation
-- Core: profiles, user_roles, audit_logs + RBAC, RLS, PostGIS.
-- Tabel geografis (stasiun, jalur rel) dibuat di Phase 3, bukan di sini.

-- ---------------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------------
create extension if not exists postgis with schema extensions;

-- ---------------------------------------------------------------------------
-- Schema privat untuk fungsi SECURITY DEFINER (tidak diekspos oleh API)
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------------
-- Role: hanya tiga (Admin, Contributor, User)
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('user', 'contributor', 'admin');

-- ---------------------------------------------------------------------------
-- Tabel
-- ---------------------------------------------------------------------------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text unique check (username ~ '^[a-z0-9_]{3,30}$'),
  display_name text check (char_length(display_name) <= 80),
  avatar_url   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.user_roles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       public.app_role not null default 'user',
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index user_roles_role_idx on public.user_roles (role);

create table public.audit_logs (
  id          bigint generated always as identity primary key,
  actor_id    uuid references auth.users (id) on delete set null,
  action      text not null,
  entity_type text not null,
  entity_id   text,
  before_data jsonb,
  after_data  jsonb,
  metadata    jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id, created_at desc);
create index audit_logs_actor_idx  on public.audit_logs (actor_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helper RBAC (dipakai oleh kebijakan RLS)
-- ---------------------------------------------------------------------------
create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles
    where user_id = (select auth.uid())
      and role = 'admin'
  );
$$;
revoke all on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Trigger functions
-- ---------------------------------------------------------------------------
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.set_updated_at() from public, anon, authenticated;

-- Akun baru otomatis menjadi User. Role TIDAK pernah diambil dari metadata
-- (raw_user_meta_data dapat dikontrol penuh oleh pengguna).
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''),
                  split_part(coalesce(new.email, ''), '@', 1)), 80)
  );

  insert into public.user_roles (user_id, role)
  values (new.id, 'user');

  return new;
end;
$$;
revoke all on function private.handle_new_user() from public, anon, authenticated;

-- Menjaga integritas role: user_id immutable, admin terakhir tidak boleh diturunkan.
create function private.guard_user_roles()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id <> old.user_id then
    raise exception 'user_id pada user_roles tidak dapat diubah';
  end if;

  if old.role = 'admin' and new.role <> 'admin' then
    -- Kunci semua baris admin agar dua penurunan bersamaan tidak lolos bersama.
    perform 1 from public.user_roles where role = 'admin' for update;
    if not exists (
      select 1 from public.user_roles
      where role = 'admin' and user_id <> old.user_id
    ) then
      raise exception 'Tidak dapat menurunkan admin terakhir';
    end if;
  end if;

  new.updated_by := (select auth.uid());
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.guard_user_roles() from public, anon, authenticated;

create function private.audit_role_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role is distinct from old.role then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data)
    values (
      (select auth.uid()),
      'user_role.update',
      'user_roles',
      new.user_id::text,
      jsonb_build_object('role', old.role),
      jsonb_build_object('role', new.role)
    );
  end if;
  return new;
end;
$$;
revoke all on function private.audit_role_change() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Trigger
-- ---------------------------------------------------------------------------
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

create trigger user_roles_guard
  before update on public.user_roles
  for each row execute function private.guard_user_roles();

create trigger user_roles_audit
  after update on public.user_roles
  for each row execute function private.audit_role_change();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles   enable row level security;
alter table public.user_roles enable row level security;
alter table public.audit_logs enable row level security;

-- profiles: terbaca publik (tidak berisi PII), edit hanya milik sendiri atau admin.
create policy profiles_select_all on public.profiles
  for select to anon, authenticated
  using (true);

create policy profiles_update_own_or_admin on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id or (select private.is_admin()))
  with check ((select auth.uid()) = id or (select private.is_admin()));

-- user_roles: baca milik sendiri atau semua (admin); ubah hanya admin.
create policy user_roles_select_own_or_admin on public.user_roles
  for select to authenticated
  using ((select auth.uid()) = user_id or (select private.is_admin()));

create policy user_roles_update_admin on public.user_roles
  for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

-- audit_logs: hanya admin yang boleh membaca. Penulisan hanya lewat trigger/server.
create policy audit_logs_select_admin on public.audit_logs
  for select to authenticated
  using ((select private.is_admin()));

-- ---------------------------------------------------------------------------
-- Grants (defense in depth di atas RLS)
-- ---------------------------------------------------------------------------
revoke all on public.profiles   from anon, authenticated;
revoke all on public.user_roles from anon, authenticated;
revoke all on public.audit_logs from anon, authenticated;

grant select on public.profiles to anon, authenticated;
grant update (username, display_name, avatar_url) on public.profiles to authenticated;

grant select on public.user_roles to authenticated;
grant update (role) on public.user_roles to authenticated;

grant select on public.audit_logs to authenticated;
