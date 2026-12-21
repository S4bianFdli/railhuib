# Fase 6b — Route matching persisten, Review Rute, simulasi mengikuti geometri

Status: **kode selesai dan diuji dengan data sintetis; BELUM diuji dengan geometri rel nyata** (database belum berisi jalur rel — lihat "Batasan data").

## Arsitektur
- **Mesin pencocokan** `src/lib/routes/match.ts` (sisi server, Node): menempelkan dua stasiun ke jaringan `railway_tracks`
  (snap ≤400 m ke ruas, bukan hanya simpul), Dijkstra di atas graf jalur, lalu:
  - `matched` — lintasan wajar (≤2,5× jarak lurus) dan tidak ada lintasan alternatif yang berbeda jalur;
  - `needs_review` — `PATH_IMPLAUSIBLE` (2,5–8× jarak lurus; kandidat disimpan), `AMBIGUOUS` (ada alternatif ≤1,25× panjang
    yang ≥25% panjangnya >80 m dari lintasan utama; jalur ganda sejajar <80 m *tidak* dianggap ambigu), `TRACKS_TRUNCATED`;
  - `unmatched` — `NO_COORDS_FROM/TO`, `FROM/TO_NOT_ON_TRACK`, `NO_TRACK_DATA`, `NO_PATH`.
  **Tidak pernah** ada garis lurus pengganti; geometri hanya berasal dari jalur di database.
- **Penyimpanan** `railway_route_matches` (migrasi `…080000`, `…080100`, `…080200`): satu baris per pasangan stasiun kanonik
  (`from_station_id < to_station_id`, unik → tanpa duplikat; arah sebaliknya memakai geometri yang sama dibalik),
  menyimpan path, panjang, rasio memutar, jarak snap, `track_ids`, `source_ids`, versi algoritma + parameter, status review.
  RLS: publik hanya melihat baris *usable* (matched & tidak ditolak & tidak usang, atau needs_review yang disetujui admin).
- **Invalidasi**: trigger menandai `stale` bila stasiun bergeser, track yang dipakai berubah/dihapus, atau track baru muncul di
  bbox pasangan yang belum cocok. Hasil usang tidak tampil sampai dicocokkan ulang. Hasil review dipertahankan hanya bila hasil
  pencocokan ulang identik.
- **Riwayat**: semua perubahan masuk `geographic_change_history` + `audit_logs` (path di-hash, bukan disalin).
- **Status perjalanan** (view `gapeka_trip_route_status`): `matched` / `partially_matched` / `needs_review` / `unmatched`
  (turunan dari ruas-ruasnya; `partially_matched` adalah status perjalanan, bukan status ruas).
- **API admin**: `POST /api/admin/routes/match` (batch ≤25, dapat dilanjutkan, tahan galat per pasangan),
  `GET …/summary`, `GET …/matches`, `GET …/matches/[id]`, `POST …/matches/[id]/review`. Publik: `GET /api/routes/geometry?ids=` (≤100).
- **UI** `/admin/routes`: ringkasan, jalankan pencocokan dengan progres, filter, peta mini kandidat (garis putus = belum disetujui),
  setujui/tolak (alasan ≥5 karakter dipaksa database), stasiun bermasalah, jadwal berkecepatan mustahil, riwayat.
- **Simulasi** (`sim-controller.ts`, `src/lib/sim/legs.ts`): klien tidak lagi membangun graf atau mencari rute. Posisi bergerak
  sepanjang geometri tersimpan; hanya KA di sekitar layar yang meminta geometri (batch ≤100, cache ≤600 ruas); KA dengan ruas
  belum tervalidasi **tidak digambar** dan dihitung "belum digambar". Tetap berlabel Schedule-Based Simulation, bukan GPS.
  **Mode Lite**: otomatis pada saveData/koneksi ≤3G/RAM ≤2 GB/core ≤2, atau sakelar manual (tersimpan): 60 marker, tanpa label, tick 3 dtk.

## Integrasi data (Jawa & Sumatra)
- Stasiun dicocokkan lewat ID publik atau kode (`code:XXX`) yang unik **dan** nama yang kompatibel; nama mirip tanpa validasi tidak diterima.
- Kebijakan koordinat tepercaya (`TRUSTED_COORD_STATUSES` di `import-trackka.ts`): hanya status koordinat TrackKA berikut dipakai sebagai
  koordinat (tetap `unverified`): cocok_nama_tepat, cocok_multi_sumber, terverifikasi_silang_sumber, terverifikasi_silang_kandidat,
  terverifikasi_peta_dan_referensi, koordinat_terverifikasi_klaster_kandidat. **Kebijakan ini keputusan saya, belum dikonfirmasi pemilik data.**
- Hasil validasi offline (`scripts/gapeka/validate-sequences.ts`) GAPEKA Jawa × master stasiun v4.8 (1.070 baris, 784 berkoordinat):
  466 kode stasiun di GAPEKA; 435 cocok unik; 30 kode tidak ada/ganda di master; 1 nama tak cocok (JIS vs Jetis); hanya 625 dari 2.089 KA
  yang seluruh stasiunnya terselesaikan, dan 168 di antaranya berkoordinat lengkap.
- **Cacat data: Kedundang (STN-0426, KDG)** — koordinat (−7,859192; 110,209412) kemungkinan besar homonim yang salah: 54 pasangan
  KDG↔YIA/Wojo menghasilkan kecepatan mustahil (mis. 16,9 km dalam 5–6 menit, 22 KA). Tidak diperbaiki otomatis (tidak boleh mengarang
  koordinat); muncul di panel "kecepatan jadwal mustahil" untuk dikoreksi lewat editor stasiun.
- **Sumatra belum terintegrasi**: file `.pdf.txt` yang dikirim bukan hasil `pdftotext -layout` (tabel mendahului judul), parser Jawa menghasilkan
  hasil salah. Perlu PDF aslinya (atau teks `-layout`).

## Hasil uji (dijalankan di sandbox)
| Uji | Hasil |
|---|---|
| SQL `supabase/tests/route_matching.sql` (32 skenario: kanonik, constraint, store/validasi, review, stale ×4 pemicu, RLS anon/admin, view, running_trips, summary) | 32/32 PASS setelah 1 bug ditemukan & diperbaiki (RPC geometri publik gagal untuk anon) |
| Kontrak payload mesin TS → `store_route_match` (matched/ambigu/NO_PATH/implausible) | PASS, upsert tanpa duplikat |
| `route-match.test.ts` (26): rute valid, snap tengah ruas, stasiun di luar jalur, tanpa koordinat, jalur putus, tanpa data, terpotong, memutar 3×/>8×, ambigu, jalur ganda, alternatif panjang, determinisme, validasi urutan | 26/26 |
| `sim-legs.test.ts` (13): penyusunan ruas, arah balik, ruas tanpa match, Lite Mode | 13/13 |
| Chromium (API di-mock): 105 KA, valid mengikuti tikungan geometri (offset 115 px dari garis lurus), tanpa-match/ditolak/selesai tidak digambar, Lite 60 marker tanpa label vs normal 102 marker | lulus, tanpa error halaman |
| Chromium admin: ringkasan, loop pencocokan 3 batch, filter, peta mini, approve tanpa alasan ditolak, approve dengan alasan | lulus |
| tsc, eslint, seluruh `npm test`, `npm run build` | bersih |
Advisor keamanan Supabase: 0 temuan.

## Batasan yang jujur
- Database **tidak berisi jalur rel** (belum ada file geometri); pencocokan di rel nyata (OSM/lainnya), performa pada jaringan Jawa/Sumatra
  penuh, dan ambang (snap 400 m, ambigu 80 m/25%/1,25×) **belum dikalibrasi** dengan data nyata.
- Tes Android low-end/jaringan lambat **tidak mungkin di sandbox**; Mode Lite baru diuji logikanya dan di Chromium headless (yang kebetulan
  terdeteksi "lemah" karena ≤2 core). Pemuatan geometri per viewport telah di-batch & di-cache, tetapi tanpa pengukuran di perangkat nyata.
- Jalur HTTP login → Supabase sungguhan belum diuji end-to-end (sandbox tak bisa menjangkau `*.supabase.co`); API admin diuji lewat tipe,
  RPC lewat SQL, UI lewat mock.
- `needs_review` bergeometri terpotong (`TRACKS_TRUNCATED`) tidak punya path sehingga tidak dapat disetujui; harus dicocokkan ulang.
- Pencocokan mencari jalur hanya dalam bbox pasangan (+bantalan 0,03° atau 60% bentang); jaringan di luar bbox tak terpakai.

## Pembaruan payload `/api/gapeka/running` (v2)
Respons kini `{v:2,total,truncated,st,legs,trips}`: stasiun & id ruas dikirim sekali, tiap perhentian `[idxStasiun, datang, berangkat, idxRuas|null, balik]`. Decoder: `decodeRunning` (`src/lib/sim/legs.ts`). Batas 3000 KA ditandai `truncated`.
