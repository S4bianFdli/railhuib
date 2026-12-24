-- Phase 7.6: foto Sensus di Supabase Storage (keputusan pengguna: Supabase dulu, R2 kemudian). Aditif.
-- Bucket privat; tampilan publik lewat signed URL yang dibuat server hanya untuk foto `visible`
-- (visible hanya dapat diaktifkan Admin pada pengajuan yang sudah diterima).
create table public.sensus_attachments (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.sensus_submissions (id) on delete cascade,
  uploaded_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  storage_path text not null unique check (char_length(storage_path) between 10 and 300),
  thumb_path text check (char_length(thumb_path) between 10 and 300),
  mime text not null check (mime in ('image/jpeg', 'image/webp', 'image/png')),
  bytes integer not null check (bytes between 1 and 3145728),
  width smallint check (width between 1 and 8000),
  height smallint check (height between 1 and 8000),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  photographer text check (char_length(photographer) <= 80),
  rights text not null default 'unknown' check (rights in ('own', 'licensed', 'permission', 'unknown')),
  visible boolean not null default false,
  created_at timestamptz not null default now()
);
create index sensus_attach_sub_idx on public.sensus_attachments (submission_id);
create index sensus_attach_user_idx on public.sensus_attachments (uploaded_by);
create index sensus_attach_hash_idx on public.sensus_attachments (sha256);
create unique index sensus_attach_hash_sub_key on public.sensus_attachments (submission_id, sha256);

create function private.sensus_attach_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_admin boolean := (select private.is_admin());
  s record;
begin
  if tg_op = 'INSERT' then
    select status, submitted_by into s from public.sensus_submissions where id = new.submission_id;
    if not found then raise exception 'Pengajuan tidak ditemukan' using errcode = 'P0002'; end if;
    if new.uploaded_by is distinct from v_uid or (s.submitted_by is distinct from v_uid and not v_admin) then
      raise exception 'Foto hanya dapat dilampirkan pada pengajuan sendiri' using errcode = '42501';
    end if;
    if s.status not in ('draft', 'needs_info', 'submitted') then
      raise exception 'Pengajuan sudah ditutup; foto tidak dapat ditambah' using errcode = '22023';
    end if;
    if new.storage_path not like new.uploaded_by::text || '/' || new.submission_id::text || '/%' then
      raise exception 'Path penyimpanan tidak sesuai pemilik/pengajuan' using errcode = '22023';
    end if;
    if (select count(*) from public.sensus_attachments a where a.submission_id = new.submission_id) >= 6 then
      raise exception 'Maksimal 6 foto per pengajuan' using errcode = '54000';
    end if;
    if (select count(*) from public.sensus_attachments a where a.uploaded_by = new.uploaded_by and a.created_at > now() - interval '24 hours') >= 60 then
      raise exception 'Batas 60 foto per 24 jam tercapai' using errcode = '54000';
    end if;
    new.visible := false;
    return new;
  else
    if not v_admin then raise exception 'Hanya Admin yang mengubah foto' using errcode = '42501'; end if;
    if new.submission_id is distinct from old.submission_id or new.storage_path is distinct from old.storage_path
       or new.sha256 is distinct from old.sha256 or new.uploaded_by is distinct from old.uploaded_by then
      raise exception 'Kolom foto tidak dapat diubah' using errcode = '42501';
    end if;
    if new.visible and not exists (select 1 from public.sensus_submissions x where x.id = new.submission_id and x.status = 'accepted') then
      raise exception 'Foto hanya dapat ditampilkan untuk pengajuan yang diterima' using errcode = '22023';
    end if;
    return new;
  end if;
end;
$$;
revoke all on function private.sensus_attach_guard() from public, anon, authenticated;
create trigger sensus_attach_guard_t before insert or update on public.sensus_attachments
  for each row execute function private.sensus_attach_guard();

alter table public.sensus_attachments enable row level security;
revoke all on public.sensus_attachments from anon, authenticated;
grant select (id, submission_id, mime, width, height, photographer, rights, visible, created_at) on public.sensus_attachments to anon;
grant select, insert, update, delete on public.sensus_attachments to authenticated;
create policy sensus_attach_select_public on public.sensus_attachments for select to anon using (visible);
create policy sensus_attach_select_auth on public.sensus_attachments for select to authenticated
  using (visible or uploaded_by = (select auth.uid()) or (select private.is_admin()));
create policy sensus_attach_insert on public.sensus_attachments for insert to authenticated
  with check (uploaded_by = (select auth.uid()));
create policy sensus_attach_update_admin on public.sensus_attachments for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy sensus_attach_delete on public.sensus_attachments for delete to authenticated
  using ((select private.is_admin()) or (uploaded_by = (select auth.uid()) and not visible
    and exists (select 1 from public.sensus_submissions s where s.id = submission_id and s.status in ('draft', 'needs_info'))));

-- Bucket + kebijakan Storage (hanya bila skema storage ada: Supabase asli; tidak ada di replika lokal).
do $$
begin
  if to_regnamespace('storage') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('sensus-photos', 'sensus-photos', false, 3145728, array['image/jpeg', 'image/webp', 'image/png'])
    on conflict (id) do nothing;
    execute $p$create policy sensus_photos_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'sensus-photos' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
    execute $p$create policy sensus_photos_select on storage.objects for select to authenticated
      using (bucket_id = 'sensus-photos' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin())))$p$;
    execute $p$create policy sensus_photos_delete on storage.objects for delete to authenticated
      using (bucket_id = 'sensus-photos' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin())))$p$;
  end if;
end $$;
