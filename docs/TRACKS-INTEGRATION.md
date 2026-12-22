# Integrasi jalur rel OSM — Tahap 3–6 (staging, normalisasi, stasiun)

> **Tidak ada perubahan pada production (trackka).** Supabase Branch tidak tersedia (hanya paket Pro; `create_branch` → "Branching is supported only on the Pro plan or above").
> Sebagai gantinya, seluruh migrasi diuji pada **replika lokal terisolasi** (PGlite + PostGIS di sandbox; shim `auth`/role Supabase; 16 migrasi lama + 3 baru diputar ulang).
> Replika bukan Supabase sungguhan (lihat "Batasan pengujian"). Migrasi baru **belum diterapkan** ke database mana pun di Supabase.

## Keputusan Anda → implementasi
| Revisi | Implementasi |
|---|---|
| Semua sumber tersimpan; inactive/other di staging; operating = kandidat | `railway_track_staging` memuat 17.741 baris; `promote_track_source` hanya `operating` (14.832 baris) |
| `is_routable` default false; hanya yang lolos seluruh validasi | `railway_tracks.is_routable not null default false`; TRUE hanya bila `routing_status='validated'`; `tracks_in_bbox` (graf matcher) kini hanya membaca `is_routable` |
| Klasifikasi terpisah | `infra_class`: main, branch, crossover, siding, yard, industrial, tourist, high_speed, light_rail, other |
| Gauge 1067 kandidat; kosong = unknown; 1435 jaringan terpisah | `gauge_status` (known/unknown/mixed/nonstandard) + `network` (conventional_1067 / standard_1435 / narrow_other / unknown); 1435 disimpan, tidak dilalui |
| Tidak mengaktifkan hanya dari operating/gauge/usage/service | Pemeriksaan tambahan: duplikat canonical, crossover harus berbagi simpul di kedua ujung, pecahan terisolasi (<3 segmen) dan komponen tanpa jalur `main` → `needs_review` |
| Region dari geometri, bukan longitude 105,9 | Poligon provinsi Natural Earth (domain publik) di `railway_region_boundaries`; porsi panjang per wilayah; garis pantai ≤2 km "near"; melintang → `crossing` (ditandai) |
| Duplikat: canonical, semua OSM ID, atribut & provenance | canonical = `osm_id` terkecil; `railway_tracks.osm_way_ids` memuat semua ID; `source_attributes` memuat properti setiap ID; alias hanya 1 baris aktif (tanpa double count) |
| Impor ≤500, idempoten, progres, isolasi kegagalan | `stage_track_chunk` (upsert + hash isi), `railway_track_import_chunks`, klien memotong ≤500 fitur & ≤1,5 MB dengan retry |
| Station-to-track candidates, koordinat asli tetap | `railway_station_track_candidates` (snap_point terpisah; stasiun tidak diubah) |

## File berubah / baru
- Migrasi (aditif): `supabase/migrations/20261222000000_track_staging.sql` (tabel, kolom baru, RLS, fungsi normalisasi), `…000100_region_boundaries_seed.sql` (16 provinsi, 157 KB), `…000200_track_pipeline.sql` (impor, analisis per langkah, review, promosi, unpromote, kandidat stasiun/celah, ringkasan, filter graf).
- API Admin: `src/app/api/admin/tracks/{source,stage,progress,analyze,promote}/route.ts`.
- UI Admin: `src/app/admin/tracks/{page,tracks-admin}.tsx` (+ tautan di beranda).
- Klien impor: `src/lib/tracks/import-client.ts`.
- Uji: `scripts/db-tests/{lib/local-db.mjs,tracks-pipeline.mjs,stations-vs-tracks.mjs}`, `scripts/tests/tracks-import-client.test.ts`; `npm run test:db` (butuh `TRACKS_GEOJSON`, `STATIONS_JSON`). Dependensi dev: `@electric-sql/pglite`, `@electric-sql/pglite-postgis`.
- Skrip audit: `scripts/tracks-audit/*`; laporan: `docs/AUDIT-TRACKS-GEOJSON.md`.

## Hasil pengujian (replika lokal, data nyata 17.741 fitur)
**`tracks-pipeline.mjs`: 44/44 lulus**, `stations-vs-tracks.mjs`: 6/6, klien impor 9/9, `npm test`/`tsc`/`eslint`/`build` bersih.
- Skema: RLS aktif di 5 tabel baru; anon tak punya akses staging/progres/celah/kandidat; fungsi memakai `search_path` terkunci dan bukan SECURITY DEFINER; migrasi baru tanpa DROP/TRUNCATE/RENAME pada objek permanen (hanya tabel temp `pg_temp`).
- Impor: 36 potongan × ≤500 = 17.741 baris, tidak ada yang hilang; ulang penuh → 17.741 "unchanged" (idempoten); perubahan isi → update bukan duplikat; potongan 501 ditolak & kegagalan dicatat tanpa merusak data lain; fitur rusak (Point, ID kosong, ID ganda) ditolak dengan alasan.
- Analisis (per langkah, terlama 6 dtk di WASM): wilayah dari geometri (Jawa 14.459, Sumatra 3.281, tak terklasifikasi 1); rute feri OSM 573010068 ditolak; 6 grup duplikat dikenali (12 OSM ID tersimpan, ≤1 dilalui per grup).
- Routing: **validated 8.971** · needs_review 182 (GAUGE_UNKNOWN 89, DANGLING_CROSSOVER 61, NO_MAIN_IN_COMPONENT 27, ISOLATED_FRAGMENT 5) · excluded 8.588. Komponen validated: **Jawa 7.686 segmen (satu jaringan)**, Sumatra 686 / 412 / 187. 7 kandidat celah ≤15 m (dicatat, tidak disambung). Gauge kosong tidak pernah validated; 1435 tidak pernah validated; siding/yard/industrial/tourist/light_rail/inactive/other tidak pernah validated.
- Promosi: dry-run tidak menulis; rollback membatalkan sepenuhnya; non-admin ditolak; 14.832 dipromosikan dalam 15 panggilan ≤1.000 (hanya operating), `is_routable` = 8.971 = jumlah validated canonical; ulang promosi → 0 (idempoten); unpromote mengosongkan tabel aktif dan staging utuh.
- Stasiun (784 koordinat terpercaya; 776 lolos batasan DB): **576 kuat (≤50 m, track validated, tunggal) · 34 perlu pemeriksaan manual · 166 tanpa kandidat ≤400 m** (148 "Tidak beroperasi"; "Beroperasi" tanpa kandidat: Arjasa, Blimbing (Malang), Garut, Kotabaru, Labakkang, Ma'rang, Mandai, Mandalle, Mangilu, Rammang-Rammang, Tanete Rilau, Teluk Mengkudu, …). Koordinat stasiun terbukti tidak berubah (hash sebelum = sesudah).

## Masalah / catatan
1. **Branch tidak tersedia (paket Free)**; replika lokal dipakai. Sebelum production: butuh persetujuan Anda atas hasil ini dan keputusan cara menerapkan (upgrade ke Pro untuk branch, atau terapkan migrasi aditif langsung).
2. Gauge kosong pada 89 segmen operating (≈8 km) memotong sebagian jalur utama Jawa (komponen utama 7.686 vs 7.846 bila diterima): perlu **tinjauan Admin** (`review_track_staging`: approve/exclude + catatan) — tidak diisi otomatis.
3. 61 crossover menggantung (tak berbagi simpul di kedua ujung) dan 27 komponen tanpa jalur utama menunggu tinjauan.
4. Duplikasi parsial (tumpang-tindih tidak identik) belum dideteksi; hanya geometri identik.
5. Stasiun v4.8: berkas ada di sesi dan dipakai untuk uji, tetapi DB production masih kosong; unggah via halaman Admin tetap diperlukan. 26 stasiun "Beroperasi/terbatas" tanpa kandidat ≤400 m perlu diperiksa (koordinat atau jalur).
6. Wilayah memakai poligon Natural Earth 1:10m yang disederhanakan (garis pantai kasar); 239 baris berstatus "near" (pantai) dan 1 "unknown".

## Batasan pengujian (jujur)
- PGlite/PostGIS-WASM ≠ Supabase: tidak menguji PostgREST, JWT sungguhan, `statement_timeout` 8 dtk (dimitigasi dengan langkah kecil), performa native, maupun advisor keamanan Supabase.
- Rute API/UI Admin baru hanya lolos typecheck/lint/build; **belum diuji end-to-end** (sandbox tak menjangkau Supabase; tidak ada login uji).
- Tahap 7 (Route Engine pada graf baru), 8 (integrasi GAPEKA Jawa/Sumatra) dan 9 (animasi dengan data nyata) **belum dikerjakan**: membutuhkan stasiun + GAPEKA di database dan pencocokan rute.

## Status tahap
| Tahap | Status |
|---|---|
| 1 Audit · 2 Laporan · 3 Skema | ✅ |
| 4 Staging import | ✅ teruji di replika (belum di Supabase) |
| 5 Validasi & normalisasi | ✅ teruji di replika |
| 6 Master stasiun | ✅ kandidat teruji di replika (master belum di DB) |
| 7 Route Engine · 8 GAPEKA · 9 Animasi | ⏸ belum; menunggu persetujuan penerapan & data di DB |


## Penerapan ke production (trackka) — 2026-12-22

Disetujui pengguna ("terapkan"). Hanya 3 migrasi aditif; **tidak ada data jalur yang diimpor/dipromosikan**.

| File repo | Nama migrasi di Supabase |
|---|---|
| 20261222000000_track_staging.sql | `track_staging` |
| 20261222000100_region_boundaries_seed.sql (76 KB, toleransi 0,004°, 16 provinsi) | `region_boundaries_seed_jawa`, `_sumatra_a`, `_sumatra_b`, `_sumatra_c`, `_sumatra_d` (dipecah agar muat per panggilan) |
| 20261222000200_track_pipeline.sql | `track_pipeline` |

Verifikasi: 16 batas wilayah, jumlah titik & validitas geometri tiap provinsi sama dengan berkas lokal; RLS aktif di 5 tabel baru;
`railway_tracks.is_routable` default false; 9 fungsi ada; tanpa EXECUTE untuk anon; staging/tracks/stations/trips tetap 0 baris.
Advisor keamanan: 0 temuan. Advisor kinerja: hanya `unused_index` (INFO, wajar karena tabel kosong).
Belum diuji di Supabase asli: impor/analisis/promosi (butuh data), batas waktu 8 detik, alur API/UI end-to-end.
