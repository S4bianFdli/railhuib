-- Perbaikan izin tabel (bukan perubahan skema/data): di production, role `authenticated` hanya punya
-- REFERENCES/TRIGGER/TRUNCATE pada tabel staging jalur, sehingga fungsi admin (SECURITY INVOKER) gagal
-- dengan "permission denied" (HTTP 403) walau kebijakan RLS admin sudah ada.
-- Hanya menambah GRANT sesuai perintah yang sudah diizinkan kebijakan RLS masing-masing tabel.
-- RLS tetap berlaku: hanya Admin (private.is_admin()) yang lolos. Tidak ada DROP/DELETE data. anon tidak diberi apa pun.

grant select, insert, update on public.railway_track_staging to authenticated;
grant select, insert, update on public.railway_track_import_chunks to authenticated;
grant select, insert, update, delete on public.railway_track_gap_candidates to authenticated;
grant select, insert, update, delete on public.railway_station_track_candidates to authenticated;
-- Analisis wilayah membaca batas wilayah; kebijakan select sudah ada (anon+authenticated), hak SELECT belum ada.
grant select on public.railway_region_boundaries to authenticated;

revoke all on public.railway_track_staging, public.railway_track_import_chunks,
  public.railway_track_gap_candidates, public.railway_station_track_candidates from anon;
