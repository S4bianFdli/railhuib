-- Unggahan galeri oleh pengguna masuk langsung terbit (status 'published'). Batas 10 foto/24 jam dan moderasi admin tetap berlaku.
drop policy if exists gallery_insert on public.gallery_photos;
create policy gallery_insert on public.gallery_photos for insert to authenticated
  with check (uploaded_by = (select auth.uid()) and moderated_by is null and status in ('published','pending'));
