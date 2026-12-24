# Phase 8 — Information Inbox: audit & rencana (Step 1–5, BELUM ada implementasi)

Tanggal audit: 2026-12-25. Status: **menunggu persetujuan** (tidak ada perubahan kode/DB untuk Phase 8).

## 1. Audit — yang sudah ada dan dapat dipakai ulang
| Kebutuhan Phase 8 | Sudah ada | Catatan |
|---|---|---|
| Auth, 3 peran, RBAC server-side | `requireRole`, `user_roles`, `private.is_admin()`, `profiles` | pakai ulang apa adanya |
| RLS + kuota + idempotensi di DB | pola Sensus (`sensus_submissions`, trigger penjaga, `Idempotency-Key`) | salin pola, bukan tabel |
| Audit log | `audit_logs` (entity_id TEXT) + `private.log_*` | pakai ulang |
| Unggah berkas aman | pola Sensus Photos: bucket privat, path `{uid}/{id}/…`, signed URL, hash SHA-256, cek objek di server | bucket baru `inbox-files` (Supabase Storage; R2 belum dikonfigurasi) |
| AI | klien NVIDIA NIM + parser tervalidasi + `sensus_ai_runs` + kuota trigger | generalisasi ke `inbox_extractions`; kunci tetap server-side |
| Pencocokan entitas | `sensus_match` (norm_number, alias, pg_trgm); `railway_stations` (trgm index), GAPEKA trips | pakai ulang untuk kandidat entitas/stasiun/kereta |
| Moderasi & UI admin | `/admin/sensus` | pola UI |
| Sumber data | `geographic_data_sources` (lisensi impor geografis) | **tidak** dipakai ulang: semantik berbeda (lisensi dataset vs. sumber informasi/berita); tabel baru dibenarkan |
| Notifikasi | tidak ada | baru (minimal) |
| Antrean/job latar | tidak ada (`pg_cron`, `pg_net`, `pgmq` tersedia tapi belum terpasang; Vercel Hobby) | lihat keputusan A |
| WhatsApp | **tidak ada kode bot** (Phase 10 belum dimulai) | hanya persiapan (keputusan D) |
| OCR | tidak ada | lihat keputusan B |
| Tujuan publikasi | tidak ada modul berita/pengumuman; galeri = Phase 9 | lihat keputusan C |

## 2. Fungsi yang belum ada
Inbox, sumber informasi, ekstraksi/OCR, pusat verifikasi (9 status), publikasi + revisi + penarikan, arsip, notifikasi, ingest WhatsApp, job latar yang bisa diulang.

## 3. Usulan skema (semua aditif, tanpa DROP)
`information_sources` (judul, URL, penerbit, tgl terbit, tgl kirim, tipe, atribusi, status verifikasi **manual**, izin pemakaian) ·
`inbox_items` (public_id `INB-0001`, pengirim, kanal [web|admin|whatsapp|link], kategori, isi ASLI tak berubah setelah kirim, status enum 9 nilai, relasi entitas tervalidasi, idempotency_key, content_hash) ·
`inbox_attachments` (path privat, mime, bytes, sha256, status pindai) ·
`inbox_extractions` (hasil AI **terpisah** dari asli: teks OCR, entitas, kandidat, ringkasan, model, prompt_version, status; selalu "saran belum terverifikasi") ·
`inbox_events` (riwayat tambah-saja: transisi status, catatan reviewer, revisi) ·
`inbox_jobs` (antrean Postgres: kunci idempoten, percobaan, backoff, `locked_until`) ·
`inbox_publications` (revisi publikasi, tujuan, status published/withdrawn/corrected, isi bertanda versi) ·
`notifications` (user_id, jenis, ref, dibaca). Bucket privat `inbox-files`.
Mesin status server-side (trigger + RPC): RECEIVED→PROCESSING→NEEDS_REVIEW→(NEEDS_MORE_INFORMATION|UNDER_VERIFICATION)→APPROVED|REJECTED→PUBLISHED→ARCHIVED; hanya Admin yang menyetujui/menerbitkan; AI tidak punya jalur menulis status.

## 4. Arsitektur
- Kirim: API → validasi zod → insert (RLS) → daftar job `extract` → respons cepat. Tidak ada OCR/AI sinkron di request pengguna.
- Pemrosesan: job diambil dengan `FOR UPDATE SKIP LOCKED`, idempoten per (item, tahap), retry dengan backoff, maksimal percobaan, bisa diulang manual oleh Admin.
- Ekstraksi: gambar → model vision NIM (usulan saja, validasi skema, field di luar skema dibuang); teks → klasifikasi+entitas; PDF → lapisan teks.
- Kandidat entitas: panggil logika `sensus_match`/pencarian stasiun & nomor KA; hasil hanya saran.
- Verifikasi: antarmuka reviewer dengan asli | ekstraksi | sumber | lampiran (signed URL, lazy) | kandidat | catatan | riwayat.
- Publikasi: pratinjau → pilih tujuan → RPC `inbox_publish` (hanya status APPROVED, hanya Admin, idempoten) → revisi/penarikan/koreksi → notifikasi.
- Arsip: pencarian (trgm/FTS), filter kategori/sumber/tanggal, paginasi keyset, riwayat audit penuh.
- Performa: halaman daftar berpaginasi (20), lampiran dimuat malas, thumbnail, tanpa pustaka berat di klien.

## 5. Risiko keamanan (ditangani di desain)
Unggahan berbahaya (hanya JPEG/PNG/WebP/PDF; cek magic bytes; tanpa SVG/HTML; tidak ada pemindai malware → disebut sebagai keterbatasan) · SSRF (tautan eksternal **tidak** diambil server di v1; hanya disimpan) · prompt injection dari teks OCR (keluaran dipaksa skema, AI tanpa tool/aksi) · data pribadi di tangkapan layar (item privat: hanya pengirim + Admin; publikasi hanya setelah Admin meninjau) · penyalahgunaan notifikasi/publikasi (hanya Admin) · spam (kuota DB + hash duplikat) · webhook palsu (verifikasi tanda tangan HMAC).

## 6. Urutan implementasi (migrasi per tahap, tiap penerapan ke production butuh izin)
8.1 skema inti + bucket + RLS + uji replika · 8.2 API kirim + unggah + UI · 8.3 job + ekstraksi AI/OCR · 8.4 pusat verifikasi + RPC · 8.5 sumber informasi · 8.6 publikasi + notifikasi · 8.7 arsip · 8.8 ingest WhatsApp (siap, nonaktif) · 8.9 uji penuh + laporan.

## 7. Keputusan yang diperlukan (lihat pertanyaan)
A. Latar belakang: Next `after()` + tabel job (tanpa infrastruktur baru, retry manual/harian) vs `pg_cron`+`pg_net` (otomatis tiap menit, perlu aktifkan ekstensi + rahasia di Vault).
B. OCR/PDF: model vision NIM (satu kunci, tanpa dependensi berat; PDF hanya lapisan teks, PDF pindaian ditandai manual) vs Tesseract.js (offline, berat/lambat) .
C. Tujuan publikasi v1: halaman Info publik + catatan terkait entitas (tidak mengubah data master/GAPEKA otomatis).
D. WhatsApp: siapkan endpoint webhook resmi (Meta Cloud API) + verifikasi tanda tangan + model izin/consent, nonaktif sampai kredensial ada; bot interaktif = Phase 10.
Asumsi peran: user/contributor mengirim (kuota contributor lebih besar), hanya Admin memverifikasi & menerbitkan.

## 8. Keputusan pengguna (2026-12-25)
- A. Job latar: **`pg_cron` + `pg_net`**. Konsekuensi: aktifkan ekstensi `pg_cron`/`pg_net` di production (perubahan production, butuh izin terpisah), cron memanggil endpoint terproteksi `/api/inbox/jobs/run` dengan rahasia bersama yang disimpan di Supabase Vault dan variabel server Vercel (dibuat acak oleh sistem, tidak lewat chat). Endpoint menolak tanpa rahasia, memproses batch kecil, idempoten, retry dengan backoff; tombol ulang manual Admin tetap ada.
- B. OCR/PDF: **vision NVIDIA NIM** (kunci `NVIDIA_API_KEY` yang sama); PDF hanya lapisan teks, PDF pindaian ditandai "perlu input manual".
- C. Tujuan publikasi v1: **halaman Info publik + catatan terkait entitas**; tidak mengubah data master stasiun/GAPEKA otomatis.
- D. WhatsApp: **ditunda ke Phase 10** (Phase 8 tidak memuat kode WhatsApp; kanal `whatsapp` tetap tersedia di enum agar tidak perlu migrasi destruktif nanti).
