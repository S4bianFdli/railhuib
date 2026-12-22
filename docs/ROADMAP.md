# RailHub — Master Roadmap

Diperbarui: 2026-12-21. Sumber: *RailHub Master Development Prompt* (Phase 1–11) + *Roadmap Update — Railway Module Expansion* (Phase 9 diperluas, Phase 12–15 baru).
Status hanya dinyatakan **Selesai** bila sudah diuji; yang diuji hanya di sandbox ditulis apa adanya.

## Aturan urutan (mengikat)

1. Semua fase yang sudah ada dipertahankan; tidak ada fase dihapus atau digabung diam-diam.
2. **Phase 6 (Railway Animation) tetap prioritas aktif.** Modul ekspansi tidak mengalihkan atau menghentikannya.
3. **Phase 12–15 tidak dikerjakan sebelum Phase 11 selesai.** Saat ini hanya perencanaan, dokumentasi, analisis dependensi, dan persiapan arsitektur.
4. Gallery Enhancement adalah bagian **Phase 9** (bukan fase terpisah).
5. KRL dan KLB **bukan website terpisah**: satu akun, satu backend, satu database, satu pencarian RailHub.
6. Audit struktur database sebelum membuat tabel baru (lihat `MODULE-DEPENDENCIES.md`).
7. Tidak ada data perjalanan, koordinat, atau formasi fiktif; tidak mengklaim data resmi bila sumber tidak mendukung; simulasi jadwal tidak pernah disebut GPS.

## Status fase

| Fase | Nama | Status | Catatan |
| --- | --- | --- | --- |
| 1 | Project Audit | ✅ Selesai | |
| 2 | Foundation | ⏳ Sebagian | Auth, role, RLS, audit, PostGIS selesai. **Cloudflare R2, worker/antrean belum ada.** |
| 3 | Geographic Foundation | ✅ Selesai (diuji di sandbox) | Impor stasiun/jalur, peta, editor admin. **Belum diuji dengan data & database nyata**; data masih kosong sampai Admin mengimpor. |
| 4 | Railway Database | ✅ Selesai (diuji di sandbox) | Lokomotif, sarana, livery, formasi + API baca + `/database`. UI tulis admin belum ada. |
| 5 | GAPEKA Manager | ⏳ Sebagian | 5a inti (versi, validasi, aktivasi atomik, API, halaman admin) ✅; 5b konversi PDF lokal ✅ (Jawa). **Belum:** batch upload multi-PDF ke R2, OCR fallback, worker, `import_batches/files/jobs/extracted_records`. Sumatra menunggu PDF/`-layout`. |
| 6 | Railway Animation | 🔶 **AKTIF** | 6a simulasi berbasis jadwal ✅ (sandbox) dengan kekurangan terdokumentasi (`AUDIT-FASE-6A.md`). **6b rute tersimpan + validasi pemetaan + review admin + simulasi mengikuti geometri + Mode Lite: kode selesai, diuji dengan data sintetis (`PHASE-6B.md`); BELUM diuji dengan geometri rel nyata dan perangkat Android low-end; Sumatra belum terintegrasi (butuh PDF/teks `-layout`). pgRouting tidak dipakai (mesin Node).** **6c jam simulasi + status kereta + kontrol waktu + detail + pencarian/filter: kode selesai, uji sintetis lulus (`PHASE-6C.md`); data nyata belum terbukti.** |
| 7 | RailHub Sensus | ⬜ Belum | |
| 8 | Information Inbox | ⬜ Belum | |
| 9 | Gallery & Community **(diperluas)** | ⬜ Rencana | Lihat bagian Phase 9. |
| 10 | WhatsApp Bot | ⬜ Belum | Membaca sumber data yang sama dengan website. |
| 11 | Final Testing | ⬜ Belum | **Gerbang** menuju Phase 12. |
| 12 | KRL Network & Information | 🔒 Rencana (terkunci sampai Phase 11) | |
| 13 | KLB Center | 🔒 Rencana (terkunci) | |
| 14 | Railway Intelligence & Unique Features | 🔒 Rencana (terkunci) | |
| 15 | Expansion Integration & Testing | 🔒 Rencana (terkunci) | |

## Phase 9 — Gallery & Community Enhancement (rencana)

Gabungan cakupan awal (galeri, profil fotografer, Featured Photo, feed, diskusi, notifikasi, moderasi) dan perluasan:
galeri per **seri** lokomotif, per **nomor unit**, per **jenis kereta/rangkaian**, per **livery**, arsip foto umum, album & koleksi pengguna, profil fotografer, lokasi & tanggal (bila ada), sumber/atribusi/izin, moderasi & pelaporan.
Halaman **seri**: profil seri, spesifikasi terverifikasi, daftar unit, foto. Halaman **unit**: identitas, seri, riwayat livery, foto, riwayat informasi bersumber.
Aturan: informasi komunitas tidak dianggap resmi tanpa verifikasi; foto pihak ketiga tidak dipublikasikan tanpa dasar izin; izin dicabut → hentikan tampil publik dan simpan riwayat.
Prasyarat: R2 (Phase 2), Phase 4 (entitas sarana), model sumber/verifikasi bersama (Phase 7–8), moderasi.

## Phase 12 — KRL Network & Information (terkunci)

KRL Network Map, Station Directory, Route Planner, Schedule, Station Board, Service Information, Service Alerts, Train Formation Database, KRL Rolling Stock Gallery, Network Information.
Persyaratan: hanya jaringan/layanan yang datanya tersedia dan tervalidasi; memakai stasiun & geometri RailHub; jadwal, jaringan, dan informasi operasional dipisah; tidak mengarang jadwal/status; gangguan wajib bersumber + waktu pembaruan; simulasi ≠ GPS.

## Phase 13 — KLB Center (terkunci)

KLB Database, Schedule, Route, History, Formation, Locomotive Information, Gallery, Reports, Timeline. Catatan memuat identitas/nomor (bila ada), jenis, tanggal, asal–tujuan, urutan stasiun, lokomotif & rangkaian (bila terverifikasi), sumber, status verifikasi, riwayat perubahan. **Tiga kelas informasi dipisah:** resmi · dokumentasi historis · laporan komunitas. Sighting bukan konfirmasi perjalanan resmi.

## Phase 14 — Railway Intelligence & Unique Features (terkunci)

Live Board, Railway Atlas, Rolling Stock ID, Formation Builder, Railway Timeline, Sightings System, Data Explorer, Railway Search (terpadu). Semua memakai identitas data & sumber yang konsisten.

## Phase 15 — Expansion Integration & Testing (terkunci)

Tidak ada basis data duplikat; identitas stasiun & sarana konsisten; pencarian global; hak akses per role; RLS & validasi server-side; audit log; jejak sumber/verifikasi; responsif & ringan di perangkat rendah; semua modul dalam satu situs.

## Keputusan terbuka (perlu jawaban pemilik produk)

| # | Keputusan | Dibutuhkan sebelum | Rekomendasi |
| --- | --- | --- | --- |
| 1 | Pasang pgRouting di database trackka untuk pencocokan rute server-side | Phase 6b | Ya (tersedia v3.4.1, belum terpasang) |
| 2 | Kebijakan kepercayaan koordinat stasiun (file master v4.8: 15 status) | Phase 6b | Percayai `cocok_nama_tepat`, `cocok_multi_sumber`, `terverifikasi_*` (~780); sisanya hanya kandidat |
| 3 | PDF GAPEKA Sumatra (PDF asli atau `pdftotext -layout`) | Impor Sumatra | — |
| 4 | Kalender operasi/hari berlaku KRL & KA (tidak ada di PDF) | Phase 12 (Route Planner/Board) | Cari sumber resmi; sampai ada, tandai "tidak diketahui" |
| 5 | Sumber data gangguan & keterlambatan aktual | Phase 12 Alerts, Phase 14 Live Board | Tanpa feed valid: hanya jadwal + peringatan manual bersumber |
| 6 | Model sumber/verifikasi tunggal (menggantikan `source_reference` teks) | Phase 7 | Satu entitas sumber bersama, dirancang di Phase 7 |
| 7 | Tabel foto generik `photos` + tautan subjek vs `locomotive_photos` pada spesifikasi awal | Phase 9 | Generik (mencegah tabel duplikat per jenis subjek) |
| 8 | Entitas seri/kelas (`class` sekarang teks bebas) | Phase 9 | Tabel seri bersumber; `class` dimigrasi tanpa menghapus kolom lama |
| 9 | Kredensial Cloudflare R2 + lokasi worker (Pterodactyl?) | Phase 5 batch, 9 | — |
| 10 | Zona waktu non-WIB (WITA/WIT) untuk wilayah selain Jawa/Sumatra | Phase 6 lanjutan | Zona waktu per perjalanan/stasiun |
