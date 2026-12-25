-- Phase 8.5: Sumber informasi (aditif). Hanya Admin yang membuat/menilai sumber.
create sequence private.source_seq;
create table public.information_sources (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique default private.next_public_id('SRC', 'private.source_seq'),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  kind text not null default 'other' check (kind in ('official', 'media', 'community', 'social', 'document', 'other')),
  url text check (url is null or (char_length(url) between 12 and 500 and url ~* '^https://[^[:space:]]+$')),
  reliability text not null default 'unrated' check (reliability in ('unrated', 'official', 'reliable', 'mixed', 'unreliable')),
  notes text check (char_length(notes) <= 1000),
  active boolean not null default true,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index information_sources_name_key on public.information_sources (lower(btrim(name)));
create index information_sources_creator_idx on public.information_sources (created_by) where created_by is not null;
create trigger information_sources_updated_at before update on public.information_sources for each row execute function private.set_updated_at();

alter table public.information_sources enable row level security;
revoke all on public.information_sources from anon, authenticated;
grant select, insert, update on public.information_sources to authenticated;
create policy information_sources_admin_select on public.information_sources for select to authenticated using ((select private.is_admin()));
create policy information_sources_admin_insert on public.information_sources for insert to authenticated with check ((select private.is_admin()));
create policy information_sources_admin_update on public.information_sources for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- Penautan sumber pada kiriman (ditetapkan Admin saat meninjau; pengirim tidak dapat mengubahnya).
alter table public.inbox_items add column source_id uuid references public.information_sources (id) on delete set null;
create index inbox_items_source_idx on public.inbox_items (source_id) where source_id is not null;
