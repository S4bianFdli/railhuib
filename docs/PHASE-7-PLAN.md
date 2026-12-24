# Phase 7 — Sensus System: audit & rencana implementasi

Status: **rencana saja.** Tidak ada kode, migrasi, atau perubahan production. Menunggu persetujuan (lihat §13).
Dasar audit: repo `phase-3-geographic` @ `fe455f6`, database production `trackka` (read-only), Vercel project `railhuib`.

## 1. Audit implementasi yang ada

| Area | Kondisi nyata |
|---|---|
| Auth/role | Supabase Auth; `user_roles` (user/contributor/admin); `requireRole()` server-side di `src/lib/auth/rbac.ts`; `private.is_admin()` untuk RLS; peran hanya diubah Admin (trigger penjaga admin terakhir + audit) |
| Entitas sarana (Phase 4) | `locomotives`, `rolling_stock_units` (kategori **passenger, dining, generator, baggage, freight, inspection, special** — sudah mencakup modul 2–7), `liveries`, `train_formations` + `train_formation_units`. ID publik `LOC-/RS-/LIV-/FRM-`, nomor ternormalisasi unik (`private.norm_number`), `verification_status` (`unverified, community_assessed, verified, unresolved`), `source_reference`, constraint "status operasi wajib bersumber" |
| Tulis ke entitas | **Hanya Admin** (RLS insert/update/delete = `is_admin`). Baca publik (anon). Contributor belum punya jalur tulis apa pun |
| Riwayat/audit | `geographic_change_history` + trigger `private.log_geo_change()` sudah terpasang di 4 tabel sarana; `audit_logs` (aksi admin) |
| API/UI sarana | `src/lib/railway/resources.ts` (handler list/get/create/patch/delete generik, zod), `/api/locomotives|rolling-stock|liveries|formations`, halaman baca `/database` (tab, filter, paginasi 30) |
| Admin Center | Halaman terpisah: `/admin/stations|tracks|gapeka|routes|import`. **Belum ada beranda Admin Center/navigasi bersama** |
| Gambar/upload | **Tidak ada.** Cloudflare R2 belum dikonfigurasi (blocker roadmap sejak Phase 2). Tidak ada bucket Supabase Storage (0 bucket). Tidak ada tabel lampiran |
| Gallery / Community | **Belum ada** (Phase 9). Tidak ada profil publik/fotografer |
| AI | **Tidak ada** integrasi (tanpa SDK, kunci, atau tabel). Perlu keputusan penyedia + kunci server-side |
| Data | Production: lokomotif 0, sarana 0, livery 0, formasi 0, profil 1 (admin). Ekstensi terpasang: `pg_trgm`, `pgcrypto`, `postgis` (siap pencocokan nama/nomor) |
| Infrastruktur | Vercel Hobby (fungsi dub1, `maxDuration` 30 dtk, body 4,5 MB), tanpa antrean/worker. Pipeline CI: build harus lolos |

### Potensi konflik dengan fitur berjalan
1. **Keunikan global nomor** (`locomotives_number_key`, `rolling_stock_number_key (category, nomor)`): nomor yang dinomori ulang/diganti tidak bisa dimodelkan → perlu tabel alias/riwayat nomor (bukan mengubah indeks).
2. **Tulis admin-only**: pengajuan kontributor tidak boleh langsung ke tabel entitas → tabel pengajuan terpisah; entitas hanya ditulis lewat RPC penerimaan oleh Admin.
3. `operational_status` wajib `source_reference`: payload pengajuan harus membawa sumber.
4. Tidak ada kolom **operator** dan **seri** (hanya `class` teks; `depot` hanya di lokomotif) → ekstensi aditif.
5. `database-browser` membaca langsung API sarana: tetap dipakai, hanya menampilkan data yang sudah diterima.
6. Tidak ada R2 → foto tidak bisa disimpan sebelum keputusan penyimpanan.

## 2. Komponen/layanan yang dapat dipakai ulang
`requireRole`/`authErrorResponse`, `private.is_admin`, `RESOURCES` + handler generik (zod `text/year/opStatus/sourceFields`), `norm_number`, urutan `public_id`, `verification_status`, trigger `log_geo_change` & `set_updated_at`, `audit_logs`, pola paginasi `/database`, pola halaman Admin (`gapeka-admin` upload+validasi+aktivasi), `gapekaDbError` (503/Retry-After), pola idempoten batch import, pola uji replika (`makeDb`), `pg_trgm`.

## 3. Usulan skema database (aditif; tanpa DROP; nama dicek tidak duplikat)

**Tabel baru**
- `sensus_submissions` — `id`, `public_id` `SNS-0001`, `module` (enum 1–10: `locomotive, passenger, dining, generator, baggage, freight, inspection_special, trainset, formation, livery`), `action` (`create_entity | update_entity | add_evidence`), `target_entity_type/id` (nullable, untuk pembaruan), `payload jsonb` (divalidasi zod per modul; hanya field yang diketahui), `unknown_fields text[]` (field sengaja dibiarkan "belum diketahui"), `observed_on date`, `observed_location text` + `observed_geom geography` (opsional), `source_reference`, `evidence_note`, `status` (`draft, submitted, needs_info, accepted, rejected, merged, withdrawn`), `submitted_by`, `idempotency_key` (unik per pengguna), `content_hash` (cegah kiriman kembar), `resulting_entity_type/id`, `reviewed_by/at/note`, timestamp.
- `sensus_attachments` — `submission_id`, `kind` (photo/doc), `storage_key`, `thumb_key`, `mime`, `bytes`, `width/height`, `sha256` (deteksi foto ganda), `photographer`, `rights` (`own | licensed | permission | unknown`), `visible` (default false sampai diterima), timestamp. **Bergantung keputusan penyimpanan (R2/Supabase Storage).**
- `sensus_ai_runs` — `submission_id/attachment_id`, `provider/model`, `prompt_version`, `input_hash`, `output jsonb` (ekstraksi + confidence per field), `status`, `tokens`, `cost_estimate`, `requested_by`. **Tidak pernah menulis ke tabel entitas.**
- `sensus_duplicate_candidates` — `submission_id`, `entity_type/id` atau `other_submission_id`, `score`, `reasons text[]`, `method` (`exact_number | trgm | series_number | photo_hash | ai`), `decision` (`pending, same, different`), `decided_by`.
- `sensus_assessments` — `submission_id`, `user_id`, `verdict` (`correct | incorrect | additional`), `comment`, `additional_payload jsonb`, **`unique (submission_id, user_id)`**, `check` pengajuan bukan milik pengguna (di RPC + trigger), `updated_at`.
- `sensus_reports` — `submission_id` / `assessment_id`, `reporter_id`, `reason`, `status` (`open, actioned, dismissed`), `unique (reporter, target)`.
- `sensus_events` — jejak per pengajuan, append-only (`actor`, `event`, `from_status`, `to_status`, `meta`).
- `entity_aliases` — riwayat nomor/nama (`entity_type/id`, `old_number`, `valid_from/to`, `source_reference`) agar renumber tidak melanggar keunikan.
- `entity_merges` — `source_entity`, `target_entity`, `merged_by`, `snapshot jsonb`, `reason` (penggabungan bisa ditelusuri; entitas sumber diarsipkan, bukan dihapus).
- `railway_series` (usulan; **keputusan**) — master seri (CC201, K1, dst.) agar "seri vs nomor unit" tidak bergantung teks bebas.
- `trainsets` + `trainset_cars` (usulan; **keputusan**) — set (KRL/KRD/KA Bandara) belum ada di skema; formasi sekarang hanya lokomotif + kereta.

**Kolom aditif pada entitas** (nullable): `operator`, `series_id`, `observed_status_on`, `archived_at/merged_into`. Verifikasi memakai enum yang ada.

**Aturan status**: pengajuan `accepted` ≠ entitas `verified`. Entitas hasil penerimaan masuk `unverified`; `community_assessed` hanya diberikan oleh aturan ambang penilaian komunitas (§8) dan ditampilkan sebagai label tersendiri; `verified` hanya lewat aksi Admin eksplisit yang mencatat bukti. Tidak ada jalur AI → accepted/verified.

## 4. Desain RLS & izin
| Tabel | anon | user | contributor | admin |
|---|---|---|---|---|
| entitas sarana | baca | baca | baca | tulis (tetap) |
| `sensus_submissions` | baca hanya baris `accepted` lewat **view publik tanpa `submitted_by`** | baca miliknya | baca miliknya; insert `draft/submitted` atas nama sendiri; update hanya saat `draft/needs_info` | semua |
| `sensus_attachments` | hanya `visible` & pengajuan diterima | miliknya | miliknya | semua |
| `sensus_ai_runs` | – | – | baca milik pengajuannya | semua; insert hanya server |
| `sensus_assessments` | agregat via view | baca/ubah miliknya | insert/update miliknya | semua |
| `sensus_reports` | – | insert | insert | semua |
| `sensus_events/entity_merges` | – | – | baca peristiwa miliknya | baca/insert (via RPC) |
Prinsip: perubahan status hanya lewat **RPC `security invoker`** yang memeriksa peran dengan `private.is_admin()`/`auth.uid()`; tidak ada UPDATE status langsung (kolom status dilindungi trigger). Penilaian komunitas oleh `contributor`+ (usulan; **keputusan**: apakah `user` boleh menilai?). Identitas kontributor tidak pernah tampil publik kecuali `show_attribution` = true di profil (default false). Role tetap 3.

## 5. Arsitektur API / server action
Route handler (pola yang ada, zod, `requireRole`, `gapekaDbError`):
`POST /api/sensus/submissions` (header `Idempotency-Key`), `PATCH …/[id]` (draft), `POST …/[id]/submit|withdraw`, `GET /api/sensus/submissions` (paginasi kursor, filter modul/status/seri), `GET …/[id]`, `POST …/[id]/attachments` (tanda tangan unggah → langsung ke penyimpanan, bukan lewat fungsi), `POST …/[id]/assess`, `POST …/[id]/report`, `POST /api/sensus/ai/extract`, `GET /api/sensus/match` (kandidat).
Admin: `/api/admin/sensus/queue`, `…/[id]/accept|reject|request-info|merge|verify`, `/reports`, `/history`.
Penerimaan = satu RPC transaksional `sensus_accept(submission, mode, merge_target)` yang menulis entitas (memicu `log_geo_change`), mengisi `sensus_events` + `audit_logs`, idempoten (menerima ulang = no-op).

## 6. Struktur halaman UI (mobile-first)
`/sensus` (daftar + filter, kartu ringan), `/sensus/new` (wizard 4 langkah: modul → foto → data/AI → tinjau; simpan draft lokal), `/sensus/mine`, `/sensus/[id]` (detail, bukti, penilaian), `/admin/sensus` (antrean + filter status), `/admin/sensus/[id]` (bukti, hasil AI, kandidat duplikat, aksi), `/admin/sensus/merge`, `/admin/sensus/reports`, riwayat per entitas di `/database`. Kebutuhan baru: beranda & navigasi Admin Center (belum ada).

## 7. Arsitektur pemrosesan AI
Asisten, bukan pemutus. Alur: foto dikecilkan di klien (maks 1280 px) → unggah → `POST /api/sensus/ai/extract` (server, kunci hanya di server, rate-limit per pengguna/hari, batas biaya) → keluaran terstruktur (zod): `fields{nilai, confidence, evidence}`, `unknown[]`, `ambiguities[]` → disimpan di `sensus_ai_runs` → ditampilkan **sebagai usulan yang wajib dikonfirmasi pengguna**; field confidence rendah atau ambigu diberi tanda dan tidak diisi otomatis. Pencocokan kandidat **deterministik dahulu** (nomor ternormalisasi, `pg_trgm`, seri+nomor, hash foto); AI hanya menambah saran. Prompt dibatasi "jangan menebak; tulis 'tidak diketahui'". Kegagalan AI tidak menghalangi pengajuan manual. Memerlukan penyedia + kunci (**keputusan**); tidak ada kunci di klien.

## 8. Alur penilaian komunitas
Satu penilaian aktif per akun per pengajuan (`unique`), dapat diubah (riwayat di `sensus_events`); pemilik pengajuan tidak boleh menilai (RPC + trigger); verdict `correct/incorrect/additional` (+ komentar/data tambahan), laporan (`report`) terpisah. Anti-manipulasi: akun minimal berumur N hari / punya kontribusi (parameter), kuota penilaian per hari, bobot sama (tidak ada skor reputasi di fase ini), deteksi pola (banyak akun baru menilai sama) hanya sebagai penanda ke Admin. Ambang `community_assessed` (mis. ≥3 "correct" dari akun berbeda dan 0 "incorrect" terbuka) diatur Admin; hasilnya label "Dinilai komunitas", bukan "Terverifikasi", dan dapat dicabut. Penilaian "incorrect/additional" memunculkan item ke antrean Admin.

## 9. Alur moderasi Admin
Antrean (filter status/modul/seri/ada-duplikat/dilaporkan) → periksa bukti, sumber, hasil AI, kandidat duplikat → aksi: **terima** (buat/ubah entitas), **tolak** (alasan wajib), **minta perbaikan** (`needs_info` + catatan), **gabungkan** (pilih entitas target; `entity_merges` + snapshot; sumber diarsipkan), **verifikasi** (terpisah dari terima; wajib bukti), kelola laporan. Setiap aksi: cek peran server-side, `sensus_events` + `audit_logs`, konfirmasi untuk aksi tak-terbalik, riwayat perubahan entitas tampil dari `geographic_change_history`.

## 10. Risiko kinerja & keamanan
Kinerja (Android 2–3 GB): foto besar → kecilkan di klien, thumbnail 320 px, `loading=lazy`, paginasi kursor ≤20, tanpa daftar tak terbatas, peta tidak dimuat di halaman sensus, draft di `localStorage` ringan; pencarian `pg_trgm` perlu indeks GIN; antrean admin berindeks `(status, created_at)`.
Keamanan: unggahan berbahaya (validasi MIME + ukuran di server, hapus EXIF/GPS, simpan di bucket privat, tayang hanya setelah diterima), injeksi prompt lewat teks pada foto (keluaran AI dianggap data tidak tepercaya, di-escape, tidak pernah dieksekusi), spam/pengajuan kembar (idempotency + `content_hash` + kuota), pencurian foto pihak ketiga (field `rights`, takedown mengubah `visible`), kebocoran identitas (view publik tanpa `submitted_by`), brigading penilaian, biaya AI membengkak (kuota + batas), serangan unggah ke Hobby (batas body 4,5 MB → unggah langsung ke penyimpanan), tanpa rate limit aplikasi saat ini (**tambahkan** untuk endpoint tulis).

## 11. Daftar implementasi berurutan
| # | Tahap | Isi | Kriteria penerimaan |
|---|---|---|---|
| 7.0 | Keputusan & prasyarat | §13 dijawab; penyimpanan foto dipilih | Keputusan tercatat |
| 7.1 | Skema inti + RLS | submissions, events, assessments, reports, aliases, merges, ekstensi kolom; RPC status | Migrasi aditif lolos replika; uji RLS per peran (anon/user/contributor/admin); tanpa DROP; persetujuan sebelum production |
| 7.2 | Pengajuan teks (tanpa foto) | API + wizard, idempotensi, validasi zod per modul 1–10, "belum diketahui" | Kirim ulang tidak menggandakan; field tak bersumber ditolak; uji unit+DB |
| 7.3 | Pencocokan & duplikat | `sensus_duplicate_candidates`, `/api/sensus/match` | Uji: nomor sama/dengan spasi/strip, tipo ±1, seri sama; tidak ada auto-merge |
| 7.4 | Admin moderasi | antrean, terima/tolak/minta-info, `sensus_accept`, riwayat | Terima idempoten; aksi tercatat di `audit_logs`; non-admin 403; entitas tidak pernah `verified` otomatis |
| 7.5 | Penilaian komunitas | assess/report, ambang `community_assessed` | Satu penilaian/akun/pengajuan; self-assessment ditolak; update mengganti, bukan menambah |
| 7.6 | Foto & lampiran | penyimpanan, thumbnail, hapus EXIF, `rights` | Unggah ≤ batas; hanya diterima yang publik; uji di emulasi mobile |
| 7.7 | AI-assisted | `/ai/extract`, `sensus_ai_runs`, UI konfirmasi | AI tidak menulis entitas (uji); confidence rendah tidak terisi otomatis; kuota berfungsi |
| 7.8 | Penggabungan & hardening | merge dengan snapshot, laporan, rate limit, uji beban ringan | Merge dapat ditelusuri; audit lengkap; advisor Supabase 0 temuan |
| 7.9 | Uji penerimaan & dokumen | uji end-to-end di Preview, laporan | Hanya klaim yang terbukti |

## 12. Ketergantungan
Keputusan penyimpanan foto (R2 belum ada; alternatif Supabase Storage), penyedia/kunci AI (server-side), ekstensi `pg_trgm` (✅ terpasang), `unaccent` (opsional), Phase 9 (galeri publik memakai lampiran Sensus — skema harus kompatibel), navigasi Admin Center.

## 13. Keputusan yang dibutuhkan sebelum implementasi
1. **Penyimpanan foto**: Cloudflare R2 (butuh akun/kunci dari Anda) atau Supabase Storage sebagai awal (tanpa kredensial baru, batas kuota Free/Pro) — atau kerjakan 7.1–7.5 dulu tanpa foto.
2. **AI**: penyedia dan kunci (disimpan sebagai secret server di Vercel; tidak lewat chat); atau tunda 7.7.
3. **Siapa yang boleh mengirim/menilai**: kirim = contributor+? nilai = contributor+ atau semua user?
4. **Seri & trainset**: tambah `railway_series` dan `trainsets`, atau tetap `class` teks dan formasi yang ada?
5. **Atribusi**: nama kontributor publik hanya bila setuju (usulan) — setuju?
