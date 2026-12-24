-- Phase 7.6b: foto yang sudah ditampilkan (visible) dapat dibaca publik lewat signed URL.
-- Fungsi pembantu SECURITY DEFINER di skema private (tidak dapat dipanggil klien) agar kebijakan Storage
-- dapat memeriksa tabel lampiran tanpa membuka kolom storage_path ke anon.
create function private.sensus_photo_visible(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sensus_attachments a where a.visible and (a.storage_path = p_name or a.thumb_path = p_name));
$$;
-- anon perlu USAGE agar kebijakan Storage dapat memanggil fungsi ini. Skema private tidak diekspos PostgREST;
-- fungsi penjaga lain sudah di-REVOKE EXECUTE dari anon/authenticated.
grant usage on schema private to anon;
revoke all on function private.sensus_photo_visible(text) from public;
grant execute on function private.sensus_photo_visible(text) to anon, authenticated;

do $$
begin
  if to_regnamespace('storage') is not null then
    execute $p$create policy sensus_photos_select_visible on storage.objects for select to anon, authenticated
      using (bucket_id = 'sensus-photos' and (select private.sensus_photo_visible(name)))$p$;
  end if;
end $$;
