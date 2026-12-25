-- Phase 8.4/8.6/8.7: tinjauan Admin, publikasi (halaman Info), notifikasi, pencarian arsip. Aditif.
create extension if not exists pg_trgm with schema extensions;
create index inbox_items_title_trgm on public.inbox_items using gin (title extensions.gin_trgm_ops);

create sequence private.pub_seq;
create table public.inbox_publications (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique default private.next_public_id('PUB', 'private.pub_seq'),
  item_id uuid references public.inbox_items (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 3 and 160),
  summary text not null check (char_length(btrim(summary)) between 3 and 500),
  body text check (char_length(body) <= 8000),
  category public.inbox_category not null default 'other',
  basis text not null check (basis in ('official_source', 'admin_verified', 'community_report')),
  source_name text check (char_length(source_name) <= 120),
  source_url text check (source_url is null or (char_length(source_url) between 12 and 500 and source_url ~* '^https://[^[:space:]]+$')),
  related jsonb not null default '[]'::jsonb check (jsonb_typeof(related) = 'array' and jsonb_array_length(related) <= 10),
  valid_until date,
  status text not null default 'published' check (status in ('published', 'withdrawn')),
  revision integer not null default 1,
  correction_note text check (char_length(correction_note) <= 500),
  withdrawn_reason text check (char_length(withdrawn_reason) <= 500),
  published_by uuid references auth.users (id) on delete set null,
  published_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint pub_withdraw_reason check (status <> 'withdrawn' or withdrawn_reason is not null)
);
create unique index inbox_pub_item_active on public.inbox_publications (item_id) where status = 'published' and item_id is not null;
create index inbox_pub_feed_idx on public.inbox_publications (status, published_at desc);
create index inbox_pub_category_idx on public.inbox_publications (category, published_at desc);
create index inbox_pub_by_idx on public.inbox_publications (published_by) where published_by is not null;
create index inbox_pub_title_trgm on public.inbox_publications using gin (title extensions.gin_trgm_ops);

alter table public.inbox_publications enable row level security;
revoke all on public.inbox_publications from anon, authenticated;
-- Publik membaca kolom aman saja (tanpa item_id / published_by). Penulisan lewat fungsi Admin.
grant select (id, public_id, title, summary, body, category, basis, source_name, source_url, related, valid_until, status, revision, correction_note, published_at, updated_at) on public.inbox_publications to anon, authenticated;
grant select on public.inbox_publications to authenticated;
create policy inbox_pub_public_select on public.inbox_publications for select to anon, authenticated using (status = 'published');
create policy inbox_pub_admin_select on public.inbox_publications for select to authenticated using ((select private.is_admin()));

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('needs_more_information', 'approved', 'rejected', 'published', 'withdrawn')),
  item_id uuid references public.inbox_items (id) on delete cascade,
  title text not null check (char_length(title) <= 200),
  body text check (char_length(body) <= 500),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_item_idx on public.notifications (item_id) where item_id is not null;
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy notifications_own_select on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_own_update on public.notifications for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Notifikasi ke pengirim saat Admin memutuskan (definer; dipicu perubahan status).
create function private.inbox_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_title text; v_kind text;
begin
  if new.status is not distinct from old.status then return null; end if;
  if new.status = 'needs_more_information' then v_kind := 'needs_more_information'; v_title := 'Admin meminta informasi tambahan: ' || new.title;
  elsif new.status = 'approved' then v_kind := 'approved'; v_title := 'Kiriman Anda disetujui: ' || new.title;
  elsif new.status = 'rejected' then v_kind := 'rejected'; v_title := 'Kiriman Anda ditolak: ' || new.title;
  elsif new.status = 'published' then v_kind := 'published'; v_title := 'Kiriman Anda diterbitkan: ' || new.title;
  elsif new.status = 'archived' and old.status = 'published' then v_kind := 'withdrawn'; v_title := 'Terbitan ditarik: ' || new.title;
  else return null; end if;
  insert into public.notifications (user_id, kind, item_id, title, body) values (new.submitted_by, v_kind, new.id, left(v_title, 200), left(new.review_message, 500));
  return null;
end;
$$;
revoke all on function private.inbox_notify() from public, anon, authenticated;
create trigger inbox_notify_t after update of status on public.inbox_items for each row execute function private.inbox_notify();

-- Terbitkan (Admin): kiriman harus approved; isi publik DITULIS Admin terpisah dari isi asli. Lalu item -> published.
create function public.inbox_publish(
  p_item uuid, p_title text, p_summary text, p_body text, p_basis text,
  p_valid_until date default null, p_source_name text default null, p_source_url text default null, p_related jsonb default '[]'::jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare it public.inbox_items%rowtype; v_id uuid; v_src public.information_sources%rowtype;
begin
  if not (select private.is_admin()) then raise exception 'Hanya Admin yang dapat menerbitkan' using errcode = '42501'; end if;
  select * into it from public.inbox_items where id = p_item for update;
  if not found then raise exception 'Kiriman tidak ditemukan' using errcode = 'P0002'; end if;
  if it.status <> 'approved' then raise exception 'Hanya kiriman berstatus approved yang dapat diterbitkan' using errcode = '22023'; end if;
  if it.source_id is not null then select * into v_src from public.information_sources where id = it.source_id; end if;
  insert into public.inbox_publications (item_id, title, summary, body, category, basis, source_name, source_url, related, valid_until, published_by)
  values (p_item, p_title, p_summary, p_body, it.category, p_basis, coalesce(p_source_name, v_src.name), coalesce(p_source_url, v_src.url, it.external_url), coalesce(p_related, '[]'::jsonb), p_valid_until, (select auth.uid()))
  returning id into v_id;
  update public.inbox_items set status = 'published' where id = p_item;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, after_data)
  values ((select auth.uid()), 'inbox.publish', 'inbox_publication', v_id::text, jsonb_build_object('item', it.public_id, 'basis', p_basis));
  return v_id;
end;
$$;

-- Koreksi terbitan: revisi naik, jejak sebelum/sesudah di audit_logs.
create function public.inbox_publication_revise(p_pub uuid, p_title text, p_summary text, p_body text, p_correction text, p_valid_until date default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare old_row public.inbox_publications%rowtype; v_rev integer;
begin
  if not (select private.is_admin()) then raise exception 'Hanya Admin' using errcode = '42501'; end if;
  if p_correction is null or char_length(btrim(p_correction)) < 3 then raise exception 'Catatan koreksi wajib' using errcode = '22023'; end if;
  select * into old_row from public.inbox_publications where id = p_pub for update;
  if not found or old_row.status <> 'published' then raise exception 'Terbitan tidak ditemukan atau sudah ditarik' using errcode = '22023'; end if;
  update public.inbox_publications set title = p_title, summary = p_summary, body = p_body, valid_until = p_valid_until,
    correction_note = left(p_correction, 500), revision = old_row.revision + 1, updated_at = now() where id = p_pub returning revision into v_rev;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data)
  values ((select auth.uid()), 'inbox.publication_revised', 'inbox_publication', p_pub::text,
    jsonb_build_object('title', old_row.title, 'summary', old_row.summary, 'body', old_row.body, 'revision', old_row.revision),
    jsonb_build_object('title', p_title, 'summary', p_summary, 'body', p_body, 'revision', v_rev, 'correction', p_correction));
  return v_rev;
end;
$$;

-- Tarik terbitan: alasan wajib; kiriman diarsipkan; pengirim diberi tahu.
create function public.inbox_withdraw(p_pub uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare pb public.inbox_publications%rowtype;
begin
  if not (select private.is_admin()) then raise exception 'Hanya Admin' using errcode = '42501'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'Alasan penarikan wajib' using errcode = '22023'; end if;
  select * into pb from public.inbox_publications where id = p_pub for update;
  if not found or pb.status <> 'published' then raise exception 'Terbitan tidak ditemukan atau sudah ditarik' using errcode = '22023'; end if;
  update public.inbox_publications set status = 'withdrawn', withdrawn_reason = left(p_reason, 500), withdrawn_at = now(), updated_at = now() where id = p_pub;
  if pb.item_id is not null then update public.inbox_items set status = 'archived' where id = pb.item_id and status = 'published'; end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data)
  values ((select auth.uid()), 'inbox.withdraw', 'inbox_publication', p_pub::text, jsonb_build_object('status', 'published'), jsonb_build_object('status', 'withdrawn', 'reason', p_reason));
end;
$$;

revoke all on function public.inbox_publish(uuid, text, text, text, text, date, text, text, jsonb), public.inbox_publication_revise(uuid, text, text, text, text, date), public.inbox_withdraw(uuid, text) from public, anon;
grant execute on function public.inbox_publish(uuid, text, text, text, text, date, text, text, jsonb), public.inbox_publication_revise(uuid, text, text, text, text, date), public.inbox_withdraw(uuid, text) to authenticated;
