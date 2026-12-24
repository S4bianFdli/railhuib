-- Phase 8.1: Information Inbox — skema inti (aditif, tanpa DROP). Lihat docs/PHASE-8-PLAN.md.
-- Isi asli pengiriman TIDAK berubah setelah dikirim. Ekstraksi AI (8.3) disimpan terpisah.
-- Hanya Admin yang memverifikasi/menyetujui; status diatur mesin status di trigger.
create type public.inbox_status as enum
  ('received', 'processing', 'needs_review', 'needs_more_information', 'under_verification', 'approved', 'rejected', 'published', 'archived');
create type public.inbox_channel as enum ('web', 'admin', 'whatsapp', 'link');
create type public.inbox_category as enum ('schedule', 'disruption', 'service', 'infrastructure', 'fleet', 'event', 'other');

create sequence private.inbox_seq;

create table public.inbox_items (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique default private.next_public_id('INB', 'private.inbox_seq'),
  submitted_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  contributor_name text check (char_length(contributor_name) <= 80),
  channel public.inbox_channel not null default 'web',
  category public.inbox_category not null default 'other',
  title text not null check (char_length(btrim(title)) between 3 and 160),
  body text check (char_length(body) <= 8000),
  external_url text check (char_length(external_url) between 12 and 500 and external_url ~* '^https://[^[:space:]]+$'),
  observed_on date,
  related jsonb not null default '[]'::jsonb check (jsonb_typeof(related) = 'array' and jsonb_array_length(related) <= 10),
  status public.inbox_status not null default 'received',
  review_message text check (char_length(review_message) <= 1000),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  content_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inbox_has_content check (body is not null or external_url is not null),
  constraint inbox_decision_msg check (status not in ('rejected', 'needs_more_information') or review_message is not null),
  constraint inbox_idem_key unique (submitted_by, idempotency_key)
);
create unique index inbox_content_key on public.inbox_items (submitted_by, content_hash) where status not in ('rejected', 'archived');
create index inbox_queue_idx on public.inbox_items (status, created_at);
create index inbox_owner_idx on public.inbox_items (submitted_by, created_at desc);
create index inbox_category_idx on public.inbox_items (category, created_at desc);
create index inbox_reviewed_by_idx on public.inbox_items (reviewed_by) where reviewed_by is not null;
create trigger inbox_items_updated_at before update on public.inbox_items for each row execute function private.set_updated_at();

create table public.inbox_attachments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.inbox_items (id) on delete cascade,
  uploaded_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  storage_path text not null unique check (char_length(storage_path) between 10 and 300),
  original_name text check (char_length(original_name) <= 120),
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  bytes integer not null check (bytes between 1 and 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status text not null default 'unchecked' check (scan_status in ('unchecked', 'ok', 'rejected')),
  created_at timestamptz not null default now()
);
create index inbox_attach_item_idx on public.inbox_attachments (item_id);
create index inbox_attach_user_idx on public.inbox_attachments (uploaded_by);
create unique index inbox_attach_hash_key on public.inbox_attachments (item_id, sha256);

-- Riwayat tambah-saja. visibility 'submitter' = terlihat pengirim; 'internal' = hanya Admin.
create table public.inbox_events (
  id bigint generated always as identity primary key,
  item_id uuid not null references public.inbox_items (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('created', 'status_changed', 'note', 'edited', 'attachment_added')),
  visibility text not null default 'submitter' check (visibility in ('submitter', 'internal')),
  from_status public.inbox_status,
  to_status public.inbox_status,
  message text check (char_length(message) <= 1000),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index inbox_events_item_idx on public.inbox_events (item_id, created_at);
create index inbox_events_actor_idx on public.inbox_events (actor_id) where actor_id is not null;

-- Mesin status + perlindungan kolom + kuota (invoker: RLS pemanggil tetap berlaku).
create function private.inbox_transition_ok(p_from public.inbox_status, p_to public.inbox_status)
returns boolean language sql immutable set search_path = '' as $$
  select (p_from, p_to) in (
    ('received', 'processing'), ('received', 'needs_review'), ('received', 'rejected'), ('received', 'archived'),
    ('processing', 'needs_review'), ('processing', 'received'),
    ('needs_review', 'needs_more_information'), ('needs_review', 'under_verification'), ('needs_review', 'rejected'),
    ('needs_more_information', 'received'), ('needs_more_information', 'rejected'),
    ('under_verification', 'approved'), ('under_verification', 'rejected'), ('under_verification', 'needs_more_information'),
    ('approved', 'published'), ('approved', 'rejected'), ('approved', 'archived'),
    ('published', 'archived'),
    ('rejected', 'archived')
  );
$$;

create function private.inbox_before_write()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_admin boolean := (select private.is_admin());
  v_uid uuid := (select auth.uid());
  v_limit int;
begin
  if tg_op = 'INSERT' then
    new.submitted_by := coalesce(new.submitted_by, v_uid);
    if v_uid is null or new.submitted_by is distinct from v_uid then
      raise exception 'Kiriman hanya atas nama akun sendiri' using errcode = '42501';
    end if;
    if new.status <> 'received' then raise exception 'Kiriman baru harus berstatus received' using errcode = '22023'; end if;
    new.reviewed_by := null; new.reviewed_at := null; new.review_message := null;
    new.contributor_name := (select left(coalesce(p.display_name, 'Anonim'), 80) from public.profiles p where p.id = v_uid);
    if new.channel = 'admin' and not v_admin then new.channel := 'web'; end if;
    new.content_hash := md5(lower(btrim(coalesce(new.title, ''))) || '|' || lower(btrim(coalesce(new.body, ''))) || '|' || lower(btrim(coalesce(new.external_url, ''))));
    v_limit := case when v_admin then 1000
      when exists (select 1 from public.user_roles r where r.user_id = v_uid and r.role = 'contributor') then 60 else 20 end;
    if (select count(*) from public.inbox_items i where i.submitted_by = v_uid and i.created_at > now() - interval '24 hours') >= v_limit then
      raise exception 'Batas % kiriman per 24 jam tercapai', v_limit using errcode = '54000';
    end if;
  else
    if new.public_id is distinct from old.public_id or new.submitted_by is distinct from old.submitted_by
       or new.idempotency_key is distinct from old.idempotency_key or new.created_at is distinct from old.created_at
       or new.contributor_name is distinct from old.contributor_name or new.channel is distinct from old.channel then
      raise exception 'Kolom ini tidak dapat diubah' using errcode = '42501';
    end if;
    if new.status is distinct from old.status and not private.inbox_transition_ok(old.status, new.status) then
      raise exception 'Transisi status % -> % tidak diizinkan', old.status, new.status using errcode = '22023';
    end if;
    if not v_admin then
      if old.submitted_by is distinct from v_uid then raise exception 'Bukan kiriman Anda' using errcode = '42501'; end if;
      if new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at
         or new.review_message is distinct from old.review_message or new.related is distinct from old.related and old.status <> 'received' then
        raise exception 'Kolom ini tidak dapat diubah oleh pengirim' using errcode = '42501';
      end if;
      -- pengirim hanya boleh: needs_more_information -> received (kirim ulang setelah melengkapi)
      if new.status is distinct from old.status and not (old.status = 'needs_more_information' and new.status = 'received') then
        raise exception 'Pengirim tidak dapat mengubah status ini' using errcode = '42501';
      end if;
      if old.status not in ('received', 'needs_more_information') and (
           new.title is distinct from old.title or new.body is distinct from old.body or new.external_url is distinct from old.external_url
           or new.category is distinct from old.category or new.observed_on is distinct from old.observed_on or new.related is distinct from old.related) then
        raise exception 'Isi kiriman terkunci setelah diproses' using errcode = '42501';
      end if;
      if new.title is distinct from old.title or new.body is distinct from old.body or new.external_url is distinct from old.external_url then
        new.content_hash := md5(lower(btrim(coalesce(new.title, ''))) || '|' || lower(btrim(coalesce(new.body, ''))) || '|' || lower(btrim(coalesce(new.external_url, ''))));
      end if;
    else
      -- Admin tidak boleh mengubah ISI ASLI kiriman (bukti); hanya status/catatan.
      if new.title is distinct from old.title or new.body is distinct from old.body or new.external_url is distinct from old.external_url
         or new.content_hash is distinct from old.content_hash then
        raise exception 'Isi asli kiriman tidak dapat diubah oleh peninjau' using errcode = '42501';
      end if;
      if new.status is distinct from old.status and new.status in ('approved', 'rejected', 'needs_more_information', 'under_verification', 'published') then
        new.reviewed_by := v_uid; new.reviewed_at := now();
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.inbox_before_write() from public, anon, authenticated;
create trigger inbox_before_write_t before insert or update on public.inbox_items for each row execute function private.inbox_before_write();

-- Riwayat + audit (definer, hanya dari trigger).
create function private.inbox_after_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    insert into public.inbox_events (item_id, actor_id, kind, to_status, meta)
    values (new.id, v_uid, 'created', new.status, jsonb_build_object('channel', new.channel, 'category', new.category));
  elsif new.status is distinct from old.status then
    insert into public.inbox_events (item_id, actor_id, kind, from_status, to_status, message)
    values (new.id, v_uid, 'status_changed', old.status, new.status, new.review_message);
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data)
    values (v_uid, 'inbox.' || new.status::text, 'inbox_item', new.public_id, jsonb_build_object('status', old.status), jsonb_build_object('status', new.status));
  elsif new.title is distinct from old.title or new.body is distinct from old.body or new.external_url is distinct from old.external_url
        or new.category is distinct from old.category or new.related is distinct from old.related then
    insert into public.inbox_events (item_id, actor_id, kind) values (new.id, v_uid, 'edited');
  end if;
  return null;
end;
$$;
revoke all on function private.inbox_after_write() from public, anon, authenticated;
create trigger inbox_after_write_t after insert or update on public.inbox_items for each row execute function private.inbox_after_write();

-- Lampiran: hanya pemilik (atau Admin) selama item masih received/needs_more_information.
create function private.inbox_attach_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_admin boolean := (select private.is_admin());
  it record;
begin
  if tg_op = 'INSERT' then
    select status, submitted_by, public_id into it from public.inbox_items where id = new.item_id;
    if not found then raise exception 'Kiriman tidak ditemukan' using errcode = 'P0002'; end if;
    if new.uploaded_by is distinct from v_uid or (it.submitted_by is distinct from v_uid and not v_admin) then
      raise exception 'Lampiran hanya pada kiriman sendiri' using errcode = '42501';
    end if;
    if it.status not in ('received', 'needs_more_information') then
      raise exception 'Kiriman sudah diproses; lampiran tidak dapat ditambah' using errcode = '22023';
    end if;
    if new.storage_path not like new.uploaded_by::text || '/' || new.item_id::text || '/%' then
      raise exception 'Path penyimpanan tidak sesuai pemilik/kiriman' using errcode = '22023';
    end if;
    if (select count(*) from public.inbox_attachments a where a.item_id = new.item_id) >= 5 then
      raise exception 'Maksimal 5 lampiran per kiriman' using errcode = '54000';
    end if;
    if (select count(*) from public.inbox_attachments a where a.uploaded_by = new.uploaded_by and a.created_at > now() - interval '24 hours') >= 40 then
      raise exception 'Batas 40 lampiran per 24 jam tercapai' using errcode = '54000';
    end if;
    new.scan_status := 'unchecked';
    insert into public.inbox_events (item_id, actor_id, kind, meta)
    values (new.item_id, v_uid, 'attachment_added', jsonb_build_object('mime', new.mime, 'bytes', new.bytes));
    return new;
  else
    if not v_admin then raise exception 'Hanya Admin yang mengubah lampiran' using errcode = '42501'; end if;
    if new.item_id is distinct from old.item_id or new.storage_path is distinct from old.storage_path
       or new.sha256 is distinct from old.sha256 or new.uploaded_by is distinct from old.uploaded_by or new.mime is distinct from old.mime then
      raise exception 'Kolom lampiran tidak dapat diubah' using errcode = '42501';
    end if;
    return new;
  end if;
end;
$$;
revoke all on function private.inbox_attach_guard() from public, anon, authenticated;
create trigger inbox_attach_guard_t before insert or update on public.inbox_attachments for each row execute function private.inbox_attach_guard();

-- RLS: semuanya privat (pengirim + Admin). Tidak ada akses anon.
alter table public.inbox_items enable row level security;
alter table public.inbox_attachments enable row level security;
alter table public.inbox_events enable row level security;
revoke all on public.inbox_items, public.inbox_attachments, public.inbox_events from anon, authenticated;
grant select, insert, update on public.inbox_items to authenticated;
grant select, insert, update, delete on public.inbox_attachments to authenticated;
grant select, insert on public.inbox_events to authenticated;

create policy inbox_items_select on public.inbox_items for select to authenticated
  using (submitted_by = (select auth.uid()) or (select private.is_admin()));
create policy inbox_items_insert on public.inbox_items for insert to authenticated
  with check (submitted_by = (select auth.uid()));
create policy inbox_items_update on public.inbox_items for update to authenticated
  using (submitted_by = (select auth.uid()) or (select private.is_admin()))
  with check (submitted_by = (select auth.uid()) or (select private.is_admin()));

create policy inbox_attach_select on public.inbox_attachments for select to authenticated
  using (uploaded_by = (select auth.uid()) or (select private.is_admin()));
create policy inbox_attach_insert on public.inbox_attachments for insert to authenticated
  with check (uploaded_by = (select auth.uid()));
create policy inbox_attach_update_admin on public.inbox_attachments for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy inbox_attach_delete on public.inbox_attachments for delete to authenticated
  using ((select private.is_admin()) or (uploaded_by = (select auth.uid())
    and exists (select 1 from public.inbox_items i where i.id = item_id and i.status in ('received', 'needs_more_information'))));

create policy inbox_events_select on public.inbox_events for select to authenticated
  using ((select private.is_admin()) or (visibility = 'submitter'
    and exists (select 1 from public.inbox_items i where i.id = item_id and i.submitted_by = (select auth.uid()))));
-- Catatan peninjau: hanya Admin (event dari trigger bersifat definer).
create policy inbox_events_insert_admin on public.inbox_events for insert to authenticated
  with check ((select private.is_admin()) and kind = 'note' and actor_id = (select auth.uid()));

-- Bucket privat (hanya di Supabase asli) + kebijakan Storage: pemilik atau Admin.
do $$
begin
  if to_regnamespace('storage') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('inbox-files', 'inbox-files', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
    on conflict (id) do nothing;
    execute $p$create policy inbox_files_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'inbox-files' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
    execute $p$create policy inbox_files_select on storage.objects for select to authenticated
      using (bucket_id = 'inbox-files' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin())))$p$;
    execute $p$create policy inbox_files_delete on storage.objects for delete to authenticated
      using (bucket_id = 'inbox-files' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin())))$p$;
  end if;
end $$;
