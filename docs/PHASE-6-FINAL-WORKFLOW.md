# Phase 6 Final — Alur produksi hibrida (Admin Web + verifikasi SQL)

Status: **audit implementasi & persiapan saja. Tidak ada perubahan production. Tidak ada SQL import yang dijalankan.**

## 1. Kesiapan Admin Web — upload GeoJSON jalur (`/admin/tracks`)
| Kebutuhan | Status (kode) | Catatan |
|---|---|---|
| Upload GeoJSON besar | ✅ ada | Berkas dibaca di peramban (tidak dikirim utuh) → tidak kena batas body Vercel |
| Validasi berkas | ⚠️ parsial | Hanya cek `FeatureCollection`. Fitur rusak ditolak di server per baris (alasan dicatat), **belum ada pratinjau/ringkasan validasi sebelum menulis** |
| Batch | ✅ | ≤500 fitur DAN ≤1,5 MB per permintaan (11,8 MB ≈ 36 potongan) |
| Progres | ✅ | "Potongan x/y · baru · diubah · sama · ditolak · gagal" |
| Retry otomatis | ✅ | 3 percobaan, backoff; satu potongan gagal tidak menghentikan lainnya |
| Retry potongan gagal | ⚠️ parsial | Hanya dengan memilih ulang berkas yang sama (semua potongan dikirim ulang; yang sudah masuk "unchanged"). Tidak ada tombol "ulangi yang gagal"; hanya 10 nomor potongan gagal pertama ditampilkan |
| Idempoten / tanpa duplikasi saat retry | ✅ (teruji di replika) | upsert `(source_id, osm_id)` + hash isi; ulang penuh → semua "unchanged". Catatan: tiap pemilihan berkas membuat **baris batch baru** (bukan baris jalur) |
| Laporan error per fitur | ⚠️ parsial | Jumlah "ditolak" tampil; **rincian alasan per fitur tidak ditampilkan** (tercatat di `railway_track_import_chunks.detail`, bisa dibaca lewat SQL) |
| Versi dataset | ⚠️ parsial | Sumber + batch ID; tidak ada label versi yang dapat dibaca manusia |
| Analisis, dry-run & promosi | ✅ | Analisis per langkah (agar <8 dtk), dry-run, promosi ≤1.000/panggilan, `unpromote` ada di API |
| Pengujian | ❌ **belum diuji end-to-end** | Hanya typecheck/lint/build + replika PGlite; **tidak pernah dijalankan terhadap Supabase asli** |
| Halaman lama | ⚠️ membingungkan | Beranda juga menautkan `/admin/import/tracks` (pengimpor lama, batas 4 MB, **tidak cocok untuk 11,8 MB**). Pakai `/admin/tracks`. |

Perbaikan yang saya usulkan (belum dikerjakan, menunggu persetujuan): pratinjau validasi sebelum menulis, tombol "ulangi potongan gagal" dengan daftar lengkap, laporan alasan penolakan per fitur (unduh CSV), label versi, tautan lama dialihkan.

## 2. Kesiapan Admin Web — upload GAPEKA (`/admin/gapeka`)
| Kebutuhan | Status | Catatan |
|---|---|---|
| Upload PDF | ❌ **tidak ada** | UI hanya menerima JSON `railhub-gapeka/1` ≤4 MB. PDF Jawa (10,4 MB) diubah **di luar aplikasi** (`pdftotext` + `scripts/gapeka/pdf-to-interchange.ts`) |
| Ekstraksi / OCR | ❌ | Ekstraksi memakai teks PDF (PDF Jawa berteks; hasil nyata: 2.089 perjalanan, 48.685 baris, 0 isu parse). **OCR belum ada** dan tidak diperlukan untuk PDF berteks; PDF hasil pindai tidak didukung |
| Parsing perjalanan, validasi nomor/urutan/waktu/tanggal berlaku | ✅ (skrip + validator DB) | Validator: `validate_gapeka_version` (urutan stasiun, waktu, tanggal) |
| Pencocokan stasiun | ✅ | saat unggah: kode/nama → stasiun master; tak terpetakan dilaporkan |
| Pencocokan rute fisik | ✅ (Route Engine, `/admin/routes`) | belum pernah jalan pada data production |
| Versi dataset, draft → validated → active, pratinjau | ✅ | Aktivasi hanya untuk versi `validated`, atomik, ada `gapeka_activation_logs`. Tidak otomatis aktif |
| Pengujian | ❌ end-to-end production belum | uji replika + data nyata (sim-real 35/35) |

**Usulan untuk "Upload PDF di Admin Web"**: ekstraksi teks PDF **di peramban** (pdf.js, berkas 10 MB tidak dikirim ke server), parser yang sama dijalankan di klien, hasil dipotong per ≤3 MB dan dikirim ke endpoint versi yang ada (draft) → pratinjau validasi → aktivasi manual. Alternatif tanpa membangun: Anda unggah JSON hasil skrip saya (3 MB, 1 bagian) lewat halaman yang sudah ada. Pembangunan fitur PDF di Admin Web adalah pekerjaan baru yang belum disetujui.
Sumatra: tetap "belum tersedia".

## 3. SQL import master stasiun (siap, TIDAK dijalankan)
Dibuat oleh `scripts/stations/make-import-sql.mts` dari v4.8 (SHA-256 `7f25f5d7…c777`), memakai fungsi yang sama dengan Admin Web (`public.import_stations`):
`00_pratinjau_read_only.sql` (p_commit=false, tidak menulis) → `01_buat_batch.sql` → `02..04_impor_chunk_N.sql` (500 baris, hanya baris berstatus `new`; yang sudah ada **tidak ditimpa**) → `05_tutup_batch_dan_audit.sql`.
- Idempoten: ID batch deterministik dari hash berkas; chunk diulang → 0 sisipan; audit log tidak ganda.
- Opsi `--withhold=STN-0344,STN-0388`: koordinat Jetis (Ponorogo)/Kanigoro ditahan (titik identik). Hasil: **1.070 stasiun, 783 berkoordinat, 989 berkode**, 0 ditolak.
- **Terbukti di replika lokal** (`scripts/db-tests/verify-sql-replica.mts`): pratinjau tidak menulis; impor → 1.070; ulang → tetap 1.070; 1 batch completed; 1 audit log; 33/33 pernyataan verifikasi bisa dijalankan.
- **Belum terbukti di Supabase asli.** Alternatif yang setara: unggah berkas 1,4 MB di `/admin/import/stations` (mode pratinjau lalu commit). Hanya pilih satu dari dua jalur.
- Backup: tabel stasiun production 0 baris dan jalur ini hanya menambah baris (tanpa UPDATE/DELETE/DROP); "backup" = batch ID, sehingga baris dapat ditelusuri `import_batch_id`.

## 4. Skrip verifikasi SQL (read-only)
`supabase/verify/production-verification.sql` — stasiun, jalur (staging/aktif/routable/provenance/geometri/duplikat), GAPEKA (versi, perjalanan, perhentian, integritas, dataset aktif), pencocokan rute (matched/unresolved/needs_review per leg dataset aktif), RLS dan hak anon. Hanya `SELECT`; 33/33 pernyataan dieksekusi di replika. Nilai yang diharapkan ditulis di komentar.

## 5. Checklist uji autentikasi production (Anda jalankan; jangan bagikan password/JWT/token/secret)
Gunakan peramban (DevTools → Application/Network). Laporkan **hanya kode status & pesan**, jangan salin nilai cookie/token.
1. **Login**: login akun Admin → diarahkan benar; login salah sandi → pesan galat generik, tidak membocorkan "email tidak ada".
2. **Sesi**: `GET /api/me` (saat login) → 200 dengan `role`; setelah logout → 401. Cookie `sb-…-auth-token` ber-flag `HttpOnly`? (lihat kolom HttpOnly/Secure/SameSite; laporkan ya/tidak saja).
3. **Refresh token**: biarkan tab terbuka > masa berlaku access token (default 1 jam) lalu buka halaman admin → tetap login tanpa diminta ulang (proxy me-refresh). Laporkan lolos/tidak.
4. **Token kedaluwarsa/tak valid**: hapus cookie auth di DevTools lalu `GET /api/admin/routes/summary` → 401 (bukan 500, bukan data).
5. **Otorisasi**: login sebagai User biasa dan Contributor → `GET /api/admin/gapeka/versions`, `POST /api/admin/tracks/promote`, `PATCH /api/admin/users/<id>/role` → 403. Admin → 200. Ubah peran hanya oleh Admin.
6. **Tanpa login**: `/api/admin/*` → 401; `/admin/*` → redirect `/login`; endpoint publik (`/api/gapeka/active`, `/api/stations/geojson`) → 200.
7. **RLS**: tanpa login, `/api/stations/geojson` hanya mengembalikan kolom publik (tanpa `created_by`). (Saya periksa sisi DB lewat SQL: 27 tabel RLS aktif; anon hanya 4 RPC.)
8. **Privilege escalation**: sebagai User, coba `PATCH /api/stations/<id>` → 403/401.
9. **Cache publik**: `/api/gapeka/window` memiliki `Cache-Control: public` — pastikan responsnya tidak memuat data per-pengguna (memang tidak).
Bukti yang saya terima: tabel hasil (endpoint → status). Saya tidak butuh nilai token/cookie.

## 6. Prosedur uji timeout (production)
Prinsip: bedakan empat lapis, jangan menyamakan "query SQL lambat" dengan perilaku aplikasi.
| Lapis | Batas | Gejala | Cara membuktikan |
|---|---|---|---|
| **Timeout database** | PostgREST role API ≈ 8 dtk (`statement_timeout`) | RPC mengembalikan `57014` → aplikasi 503 + `Retry-After: 10` + pesan generik | Respons API, **dan** log Postgres/API (saya baca via `query_logs`: cari `57014`/`canceling statement due to statement timeout`) |
| **Timeout aplikasi (fungsi Vercel)** | Tidak ada `maxDuration` di kode → default platform | 504 `FUNCTION_INVOCATION_TIMEOUT` | Log Vercel (Runtime Logs). Di desain, DB (8 dtk) harus habis lebih dulu dari fungsi → tidak diharapkan terlihat |
| **Timeout HTTP klien** | `FETCH_TIMEOUT_MS`=12 dtk (AbortController di peta) | peta menampilkan galat/backoff 5→60 dtk | DevTools → Network → "Slow 3G" atau blokir `/api/gapeka/window`; lihat backoff di tab Network |
| **Timeout jaringan** | di luar aplikasi | `TypeError: Failed to fetch`, tanpa status HTTP | DevTools → Offline; pulih otomatis saat online |

Prosedur (tanpa mengubah production):
1. **Dasar**: dengan data terisi, panggil `/api/tracks/geojson?bbox=94,-11,120,6&tolerance=0` (bbox besar, toleransi 0 = beban terberat yang sah). Catat status, durasi (Network → Timing), header `Retry-After`. Ini **dapat atau tidak** melewati 8 dtk — jika 200 cepat, DB belum terbukti timeout (bukan kegagalan).
2. Jika 503 + `Retry-After: 10` muncul → kirim waktu kejadian; saya cocokkan dengan `query_logs` (57014). Itulah bukti timeout DB + penanganan aplikasi.
3. Jika tidak ada yang melewati 8 dtk, **timeout DB tidak dapat dipaksa tanpa mengubah production** (mis. fungsi `pg_sleep`). Opsi: saya sediakan migrasi pengujian sementara (fungsi `private.test_sleep`) **hanya bila Anda menyetujui**, dihapus kembali setelah uji. Tanpa itu, penanganan timeout hanya terbukti oleh uji unit (`sim-reliability` 8/8), bukan production.
4. Uji peta: matikan jaringan 30 dtk saat peta berjalan → kereta tetap berjalan dari data terakhir; nyalakan → pulih. Catat apakah penanda hilang.
5. Jangan jalankan beban paralel besar (tidak ada rate limit aplikasi).

## Pertanyaan sebelum melanjutkan
1. Impor stasiun: via **Admin Web** (berkas 1,4 MB) atau **SQL** (saya jalankan dari sini lewat MCP)? Dengan Jetis/Kanigoro ditahan?
2. Bangun perbaikan Admin Web jalur (pratinjau, ulangi-gagal, laporan error) dan upload PDF GAPEKA di peramban, atau pakai alur yang ada?
