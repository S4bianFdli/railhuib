-- Unggah galeri untuk semua pengguna masuk; foto non-kontributor berstatus 'pending' sampai disetujui admin.
alter table public.gallery_photos drop constraint if exists gallery_photos_status_check;
alter table public.gallery_photos add constraint gallery_photos_status_check check (status in ('pending','published','hidden','rejected'));

drop policy if exists gallery_insert on public.gallery_photos;
create policy gallery_insert on public.gallery_photos for insert to authenticated
  with check (uploaded_by = (select auth.uid()) and moderated_by is null
    and ((status = 'published' and private.is_contributor()) or status = 'pending'));

drop policy if exists gallery_obj_insert on storage.objects;
create policy gallery_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'gallery-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- batas unggah pengguna biasa: 10 foto / 24 jam
create or replace function private.gallery_upload_limit() returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if (select private.is_contributor()) then return new; end if;
  select count(*) into n from public.gallery_photos where uploaded_by = new.uploaded_by and created_at > now() - interval '24 hours';
  if n >= 10 then raise exception 'Batas unggah harian tercapai. Coba lagi besok.' using errcode = 'P0001'; end if;
  return new;
end $$;
drop trigger if exists gallery_upload_limit on public.gallery_photos;
create trigger gallery_upload_limit before insert on public.gallery_photos for each row execute function private.gallery_upload_limit();
