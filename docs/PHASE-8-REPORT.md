# Phase 8 — Information Inbox: laporan implementasi

Status: **8.1–8.2 aktif di production. 8.3–8.7 selesai dan teruji LOKAL, belum diterapkan ke production** (menunggu persetujuan).

## Yang dibangun
| Tahap | Isi |
|---|---|
| 8.1–8.2 (production) | `inbox_items/attachments/events`, mesin status, kuota, RLS privat, bucket `inbox-files`; API + UI `/inbox`, `/inbox/new`, `/inbox/[id]` |
| 8.5 `20261225010000_inbox_sources.sql` | `information_sources` (Admin saja), kolom `inbox_items.source_id` (hanya Admin yang menetapkan) |
| 8.3 `20261225020000_inbox_jobs.sql` | `inbox_jobs` (antrean, retry+backoff, job macet dipulihkan, dead + retry manual Admin), `inbox_extractions` (selalu `ai_unverified`), konteks sistem terbatas (service_role hanya boleh transisi pemrosesan & mengisi hasil scan; tidak bisa mengubah isi/menyetujui) |
| 8.4/8.6/8.7 `20261225030000_inbox_publish.sql` | `inbox_publications` (publik hanya kolom aman, status published), `notifications`, fungsi `inbox_publish/_publication_revise/_withdraw` (Admin, audit sebelum/sesudah), indeks trigram pencarian |
| Kode | `src/lib/inbox/{extract,worker,service-client,admin}.ts`, `/api/inbox/jobs/run`, `/api/admin/inbox/**`, `/api/info`, `/api/notifications`, UI `/admin/inbox` (antrean/arsip, terbitan, sumber), `/info` |
| Operasional | `supabase/ops/inbox-cron.sql` (pg_cron + pg_net; BUKAN migrasi) |

## Prinsip yang ditegakkan (di database, bukan hanya UI)
- AI hanya menulis ke `inbox_extractions`; tidak ada jalur ke status/isi. Kegagalan AI/tanpa kunci → "perlu input manual" dan kiriman tetap lanjut ke peninjau.
- Hanya Admin yang menyetujui/menerbitkan; pengirim hanya bisa melengkapi dan mengirim ulang. Isi asli kiriman tidak bisa diubah siapa pun setelah dikirim (Admin pun tidak).
- Terbitan = teks tulisan Admin, terpisah dari isi asli, dengan label dasar (sumber resmi / diperiksa Admin / laporan komunitas), dapat dikoreksi (revisi + catatan publik) dan ditarik (alasan wajib; pengirim diberi tahu).
- Tautan tidak pernah dibuka sistem; PDF hanya lapisan teks (pindaian → input manual); pemeriksaan berkas = magic bytes + hash + PDF tanpa unsur aktif (bukan antivirus).

## Hasil uji (nyata, lokal)
- `inbox-core` 50/50, `inbox-flow` 71/71 (job, klaim, retry/backoff, dead, macet, konteks sistem, ekstraksi, sumber, tinjauan, publikasi anon, koreksi, tarik, notifikasi, audit), `sensus-rls` 56/56 dan seluruh `test:db` exit 0.
- `inbox-schemas` 20, `inbox-worker` 17 (scan berkas menyamar/PDF aktif, parser keluaran AI, worker dengan klien tiruan), seluruh `npm test`, tsc, eslint (0 error), `npm run build` lulus.

## BELUM teruji / batasan jujur
- Panggilan NVIDIA NIM nyata (nama model & batas ukuran gambar inline belum dikonfirmasi; kunci belum diatur).
- pg_cron/pg_net, Vault, endpoint `/api/inbox/jobs/run` dengan rahasia nyata, serta `SUPABASE_SERVICE_ROLE_KEY` di Vercel.
- Unggahan Storage nyata, signed URL, dan policy Storage; alur HTTP end-to-end dengan login nyata; perangkat Android nyata.
- Worker diuji dengan klien tiruan, bukan Supabase sungguhan. Ekstraksi PDF (`unpdf`) dan resize `sharp` belum dicoba pada berkas nyata.
- Catatan terbitan terkait entitas: tersedia lewat `/info?entity=tipe:ref` dan API; belum ditempel di halaman detail stasiun/lokomotif.
- Advisor akan menampilkan WARN "SECURITY DEFINER dapat dipanggil pengguna" untuk fungsi `inbox_publish`, `inbox_publication_revise`, `inbox_withdraw`, `inbox_job_retry` (disengaja; masing-masing memeriksa Admin di dalam fungsi dan ditolak untuk non-admin — teruji).
- WhatsApp: ditunda ke Phase 10 sesuai keputusan Anda.

## Langkah produksi (butuh persetujuan eksplisit)
1. Terapkan 3 migrasi (aditif, tanpa DROP) → verifikasi RLS/advisor.
2. Deploy aplikasi (Preview → production).
3. Tindakan pemilik (tanpa membagikan nilai): set `INBOX_JOB_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, (opsional) `NVIDIA_API_KEY` di Vercel; simpan rahasia yang sama di Vault.
4. Aktifkan pg_cron/pg_net dan jalankan `supabase/ops/inbox-cron.sql`.
