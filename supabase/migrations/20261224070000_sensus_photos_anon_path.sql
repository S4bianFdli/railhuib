-- Phase 7.6c: anon boleh membaca path foto yang sudah visible (RLS membatasi baris ke visible=true),
-- agar server dapat membuat signed URL publik. Foto non-visible tetap tidak terlihat sama sekali.
grant select (storage_path, thumb_path) on public.sensus_attachments to anon;
