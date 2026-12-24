# Phase 7.2 — Pengajuan Sensus (teks)

Hanya perubahan kode; tidak ada perubahan database selain migrasi 7.1/7.1b yang sudah disetujui.

- `src/lib/sensus/schemas.ts` — zod per modul (10 modul), `unknownFields` ("belum diketahui"), konsistensi target untuk update/bukti.
- `src/lib/sensus/handlers.ts` + `/api/sensus/submissions[/id[/submit|/withdraw]]` — buat (header `Idempotency-Key`, replay → 200), daftar (publik = hanya `accepted`; `?mine=1` login), detail, ubah draft/needs_info, kirim, tarik. Otorisasi final tetap RLS + trigger database; peran dicek server-side (`requireRole("user")`).
- `/sensus/new` — formulir mobile-first; kunci idempotensi per percobaan (tidak ganda saat klik ganda/ulang jaringan).
- Uji: `scripts/tests/sensus-schemas.test.ts` (18 lulus), `npm run build` lolos, tsc & eslint bersih.

**Belum diuji:** alur HTTP end-to-end terhadap Supabase production (sandbox tak bisa menjangkau Supabase; perlu login nyata), tampilan di perangkat nyata. Belum ada: daftar `/sensus`, `/sensus/mine`, foto, AI, pencocokan duplikat, moderasi Admin (tahap 7.3–7.7).

## 7.3–7.5 (diterapkan ke production atas persetujuan pengguna, 2026-12-24)
- Migrasi `20261224020000_sensus_match` (`sensus_match`, invoker, hanya `authenticated`), `…030000_sensus_accept` (`sensus_accept`: transaksional, idempoten, entitas baru selalu `unverified`, trainset belum dapat diterima karena belum ada tabel), `…040000_sensus_community` (`sensus_assessment_summary`, `sensus_set_community_status`).
- Catatan keamanan: `sensus_assessment_summary` sengaja SECURITY DEFINER dan dapat dipanggil publik agar angka ringkasan dapat dibaca tanpa membuka identitas penilai; hanya mengembalikan hitungan untuk pengajuan `accepted`. Advisor Supabase menandainya WARN (anon/authenticated_security_definer_function_executable) — diterima secara sadar.
- Label komunitas (`community_assessed`) hanya diterapkan oleh Admin (RPC) setelah ambang terpenuhi: ≥3 "correct" dari akun lain berumur ≥3 hari dan 0 "incorrect". Tidak pernah otomatis, tidak pernah `verified`.
- API: `/api/sensus/match`, `/api/sensus/submissions/[id]/assess|report`, `/api/admin/sensus/queue`, `/api/admin/sensus/[id]/{accept|merge|reject|request-info|community}`, `/api/admin/sensus/reports`. UI: `/sensus`, `/admin/sensus`.
- Uji replika: sensus-rls 56, sensus-match 13, sensus-accept 25, sensus-community 16 (semua lulus). Belum diuji: HTTP end-to-end ke production, UI di perangkat nyata.

## 7.6–7.7 (diterapkan ke production atas persetujuan pengguna)
- Foto: migrasi `…050000_sensus_photos`, `…060000_sensus_photos_public_read`, `…070000_sensus_photos_anon_path`. Bucket privat `sensus-photos` (3 MB, JPEG/WebP/PNG), tabel `sensus_attachments` (maks 6/pengajuan, 60/24 jam, hash unik per pengajuan, `visible` hanya dapat diaktifkan Admin untuk pengajuan diterima). Klien mengecilkan gambar & membuang EXIF/GPS (canvas), membuat thumbnail, menghitung SHA-256, mengunggah langsung ke Storage dengan sesi pengguna; server memverifikasi objek ada lalu mendaftarkan. Tampilan publik lewat signed URL 1 jam hanya untuk foto `visible`.
- AI: `…080000_sensus_ai_runs` + `/api/sensus/ai/extract` (NVIDIA NIM, model default `meta/llama-3.2-90b-vision-instruct`, dapat diganti lewat `NVIDIA_NIM_MODEL`). Kunci HANYA dari variabel server `NVIDIA_API_KEY`; tanpa kunci endpoint menjawab 503 dan formulir tetap berfungsi manual. Keluaran divalidasi terhadap skema modul; field di luar skema/nilai tak valid dibuang; semua usulan wajib dikonfirmasi pengguna; AI tidak menulis ke tabel entitas dan tidak mengubah status. Kuota 20/24 jam ditegakkan trigger.
- Uji replika: photos 19, ai 10, parser AI 11. **Belum diuji:** kebijakan Storage dan unggah/signed URL (hanya terverifikasi strukturnya di production), panggilan NVIDIA NIM nyata (sandbox tak dapat menjangkau; nama model belum dikonfirmasi), pemrosesan gambar di perangkat Android nyata.
