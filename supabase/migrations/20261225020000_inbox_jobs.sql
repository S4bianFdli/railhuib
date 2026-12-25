-- Phase 8.3: antrean job latar + hasil ekstraksi AI/OCR (usulan tak terverifikasi). Aditif.
create table public.inbox_jobs (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.inbox_items (id) on delete cascade,
  attachment_id uuid references public.inbox_attachments (id) on delete cascade,
  kind text not null check (kind in ('scan_attachment', 'extract')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'dead')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 4 check (max_attempts between 1 and 10),
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  last_error text check (char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index inbox_jobs_unique on public.inbox_jobs (item_id, coalesce(attachment_id, '00000000-0000-0000-0000-000000000000'::uuid), kind);
create index inbox_jobs_due_idx on public.inbox_jobs (status, run_after);
create index inbox_jobs_attachment_idx on public.inbox_jobs (attachment_id) where attachment_id is not null;
create trigger inbox_jobs_updated_at before update on public.inbox_jobs for each row execute function private.set_updated_at();

-- Keluaran AI selalu USULAN: tidak pernah mengubah status/isi kiriman.
create table public.inbox_extractions (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique references public.inbox_jobs (id) on delete cascade,
  item_id uuid not null references public.inbox_items (id) on delete cascade,
  attachment_id uuid references public.inbox_attachments (id) on delete set null,
  provider text not null default 'nvidia-nim',
  model text,
  prompt_version text not null,
  status text not null check (status in ('ok', 'error', 'manual_needed')),
  output jsonb not null default '{}'::jsonb,
  note text check (char_length(note) <= 500),
  ai_unverified boolean not null default true check (ai_unverified),
  created_at timestamptz not null default now()
);
create index inbox_extractions_item_idx on public.inbox_extractions (item_id, created_at desc);
create index inbox_extractions_attachment_idx on public.inbox_extractions (attachment_id) where attachment_id is not null;

alter table public.inbox_jobs enable row level security;
alter table public.inbox_extractions enable row level security;
revoke all on public.inbox_jobs, public.inbox_extractions from anon, authenticated;
grant select on public.inbox_jobs, public.inbox_extractions to authenticated;
create policy inbox_jobs_admin_select on public.inbox_jobs for select to authenticated using ((select private.is_admin()));
create policy inbox_extractions_admin_select on public.inbox_extractions for select to authenticated using ((select private.is_admin()));

create or replace function private.inbox_before_write()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_admin boolean := false; -- konteks sistem (tanpa pengguna) tidak memanggil is_admin
  v_limit int;
begin
  if v_uid is not null then v_admin := (select private.is_admin()); end if;
  if tg_op = 'INSERT' then
    new.submitted_by := coalesce(new.submitted_by, v_uid);
    if v_uid is null or new.submitted_by is distinct from v_uid then
      raise exception 'Kiriman hanya atas nama akun sendiri' using errcode = '42501';
    end if;
    if new.status <> 'received' then raise exception 'Kiriman baru harus berstatus received' using errcode = '22023'; end if;
    if not v_admin then new.source_id := null; end if;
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
    -- Konteks sistem (pekerja latar; service_role tanpa pengguna): hanya transisi pemrosesan, isi tidak boleh berubah.
    if v_uid is null then
      if new.status is not distinct from old.status
         or (old.status, new.status) not in (('received','processing'), ('received','needs_review'), ('processing','needs_review'), ('processing','received')) then
        raise exception 'Konteks sistem hanya boleh memproses status' using errcode = '42501';
      end if;
      if new.title is distinct from old.title or new.body is distinct from old.body or new.external_url is distinct from old.external_url
         or new.content_hash is distinct from old.content_hash or new.category is distinct from old.category or new.source_id is distinct from old.source_id
         or new.review_message is distinct from old.review_message then
        raise exception 'Konteks sistem tidak boleh mengubah isi' using errcode = '42501';
      end if;
      return new;
    end if;
    if not v_admin then
      if old.submitted_by is distinct from v_uid then raise exception 'Bukan kiriman Anda' using errcode = '42501'; end if;
      if new.source_id is distinct from old.source_id then raise exception 'Kolom ini tidak dapat diubah oleh pengirim' using errcode = '42501'; end if;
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
create or replace function private.inbox_attach_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_admin boolean := false;
  it record;
begin
  if v_uid is not null then v_admin := (select private.is_admin()); end if;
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
    if v_uid is null then
      -- konteks sistem: hanya hasil pemeriksaan berkas
      if new.scan_status is not distinct from old.scan_status or new.item_id is distinct from old.item_id or new.storage_path is distinct from old.storage_path
         or new.sha256 is distinct from old.sha256 or new.uploaded_by is distinct from old.uploaded_by or new.mime is distinct from old.mime or new.bytes is distinct from old.bytes then
        raise exception 'Konteks sistem hanya boleh mengisi hasil pemeriksaan' using errcode = '42501';
      end if;
      return new;
    end if;
    if not v_admin then raise exception 'Hanya Admin yang mengubah lampiran' using errcode = '42501'; end if;
    if new.item_id is distinct from old.item_id or new.storage_path is distinct from old.storage_path
       or new.sha256 is distinct from old.sha256 or new.uploaded_by is distinct from old.uploaded_by or new.mime is distinct from old.mime then
      raise exception 'Kolom lampiran tidak dapat diubah' using errcode = '42501';
    end if;
    return new;
  end if;
end;
$$;

-- Penjadwalan job (definer; dipicu insert lampiran / kiriman / kirim ulang).
create function private.inbox_enqueue()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_go boolean := false;
begin
  if tg_table_name = 'inbox_attachments' then
    insert into public.inbox_jobs (item_id, attachment_id, kind) values (new.item_id, new.id, 'scan_attachment') on conflict do nothing;
    return null;
  end if;
  if tg_op = 'INSERT' then
    v_go := true;
  elsif old.status = 'needs_more_information' and new.status = 'received' then
    v_go := true;
  end if;
  if v_go then
    -- tunda 60 dtk agar unggahan lampiran selesai dulu; kirim ulang memicu ekstraksi ulang
    insert into public.inbox_jobs (item_id, kind, run_after) values (new.id, 'extract', now() + interval '60 seconds')
    on conflict (item_id, coalesce(attachment_id, '00000000-0000-0000-0000-000000000000'::uuid), kind)
    do update set status = 'queued', attempts = 0, run_after = now() + interval '60 seconds', locked_at = null, last_error = null;
  end if;
  return null;
end;
$$;
revoke all on function private.inbox_enqueue() from public, anon, authenticated;
create trigger inbox_enqueue_attach_t after insert on public.inbox_attachments for each row execute function private.inbox_enqueue();
create trigger inbox_enqueue_item_t after insert or update of status on public.inbox_items for each row execute function private.inbox_enqueue();

-- Klaim batch (hanya service_role). Memulihkan job macet (>10 menit), menghormati batas percobaan.
create function public.inbox_jobs_claim(p_limit integer default 5)
returns table (id uuid, item_id uuid, attachment_id uuid, kind text, attempts integer, max_attempts integer)
language plpgsql security definer set search_path = '' as $$
begin
  update public.inbox_jobs j set status = 'dead', last_error = 'Batas percobaan tercapai (job macet)'
  where j.status = 'running' and j.locked_at < now() - interval '10 minutes' and j.attempts >= j.max_attempts;
  return query
  update public.inbox_jobs j set status = 'running', locked_at = now(), attempts = j.attempts + 1
  where j.id in (
    select x.id from public.inbox_jobs x
    where ((x.status = 'queued' and x.run_after <= now()) or (x.status = 'running' and x.locked_at < now() - interval '10 minutes'))
      and x.attempts < x.max_attempts
    order by (x.kind = 'extract'), x.run_after
    limit greatest(1, least(coalesce(p_limit, 5), 20))
    for update skip locked)
  returning j.id, j.item_id, j.attachment_id, j.kind, j.attempts, j.max_attempts;
end;
$$;

-- Selesai/gagal: gagal sementara -> antre ulang dengan backoff eksponensial; habis percobaan -> dead.
-- Bila ekstraksi mati, kiriman tetap dilanjutkan ke tinjauan manusia (kegagalan AI tidak memblokir).
create function public.inbox_job_finish(p_job uuid, p_ok boolean, p_error text default null, p_defer_seconds integer default null)
returns text language plpgsql security definer set search_path = '' as $$
declare j public.inbox_jobs%rowtype;
begin
  select * into j from public.inbox_jobs where id = p_job for update;
  if not found then return 'missing'; end if;
  if p_ok then
    update public.inbox_jobs set status = 'done', locked_at = null, last_error = null where id = p_job;
    return 'done';
  end if;
  if p_defer_seconds is not null then
    -- ditunda tanpa menghabiskan percobaan (mis. menunggu pemeriksaan lampiran)
    update public.inbox_jobs set status = 'queued', attempts = greatest(attempts - 1, 0), locked_at = null,
      run_after = now() + make_interval(secs => least(greatest(p_defer_seconds, 5), 600)) where id = p_job;
    return 'deferred';
  end if;
  if j.attempts >= j.max_attempts then
    update public.inbox_jobs set status = 'dead', locked_at = null, last_error = left(p_error, 500) where id = p_job;
    if j.kind = 'extract' then
      update public.inbox_items set status = 'needs_review' where id = j.item_id and status in ('received', 'processing');
    end if;
    return 'dead';
  end if;
  update public.inbox_jobs set status = 'queued', locked_at = null, last_error = left(p_error, 500),
    run_after = now() + make_interval(secs => least(30 * power(2, j.attempts)::int, 1800)) where id = p_job;
  return 'retry';
end;
$$;

-- Percobaan ulang manual oleh Admin (hanya job dead).
create function public.inbox_job_retry(p_job uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.is_admin()) then raise exception 'Hanya Admin' using errcode = '42501'; end if;
  update public.inbox_jobs set status = 'queued', attempts = 0, run_after = now(), locked_at = null, last_error = null
  where id = p_job and status = 'dead';
  if not found then raise exception 'Job tidak ditemukan atau tidak dalam status dead' using errcode = '22023'; end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, after_data)
  values ((select auth.uid()), 'inbox.job_retry', 'inbox_job', p_job::text, '{}'::jsonb);
end;
$$;

revoke all on function public.inbox_jobs_claim(integer), public.inbox_job_finish(uuid, boolean, text, integer), public.inbox_job_retry(uuid) from public, anon, authenticated;
grant execute on function public.inbox_jobs_claim(integer), public.inbox_job_finish(uuid, boolean, text, integer) to service_role;
grant execute on function public.inbox_job_retry(uuid) to authenticated;
