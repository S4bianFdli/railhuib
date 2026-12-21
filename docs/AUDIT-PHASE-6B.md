# Audit Penyelesaian Fase 6b (2026-12-21)

Cakupan: migrasi `…080000/080100/080200`, fungsi SQL, API `/api/admin/routes/*` & `/api/routes/geometry`, `/admin/routes`, simulasi, konsistensi dengan 6a.
Audit ini **tidak mengubah** kode/skema; semua uji DB dijalankan dalam transaksi yang di-rollback (DB diverifikasi kosong sesudahnya).

## Putusan: Fase 6b BELUM lulus kriteria penerimaan
Alasan utama: (1) tidak ada geometri rel di database sehingga pencocokan pada jaringan nyata belum pernah dijalankan; (2) ditemukan risiko
**kritis pada ukuran respons `/api/gapeka/running`** yang diperburuk 6b; (3) lapisan API belum diuji dengan sesi admin nyata.

## 1. Fitur yang benar-benar selesai & teruji (data sintetis)
- Tabel `railway_route_matches`: pasangan kanonik unik, constraint status↔path↔alasan, FK ke stasiun, indeks (gist bbox, gin track_ids, status parsial), RLS (publik hanya *usable*), trigger riwayat+audit, 4 pemicu invalidasi (stasiun digeser; track diubah/dihapus/ditambah).
- RPC admin `store_route_match` (validasi LineString valid, panjang ±2% vs geometri, ujung ≤1 km dari stasiun, pasangan kanonik, stasiun berkoordinat), `review_route_match` (alasan ≥5 karakter, tolak rute usang/tanpa path), `route_match_detail`, `route_mapping_summary`, `route_pairs_pending`, `tracks_in_bbox`; publik `route_match_geometries` (hanya usable).
- Mesin pencocokan Node: snap ke ruas, Dijkstra, deteksi ambigu / memutar tak wajar / jalur putus / terpotong; tanpa garis pengganti (26 tes + kontrak payload→DB).
- UI Review Rute (daftar+filter, ringkasan, stasiun bermasalah, kecepatan mustahil, peta mini, setujui/tolak, riwayat) — diuji di Chromium dengan API di-mock.
- Simulasi: posisi sepanjang geometri tersimpan, KA tanpa rute valid tidak digambar, cache & batch, Mode Lite.

## 2. Belum selesai / tidak teruji
| Item | Status |
|---|---|
| Pencocokan di rel nyata (OSM/lainnya); kalibrasi ambang | **Tidak bisa** — DB berisi 0 track |
| Integrasi GAPEKA Sumatra | Belum (butuh PDF asli / teks `-layout`) |
| API admin dengan sesi admin nyata (login→Supabase) | Belum; hanya probe tanpa login (401) + tipe + RPC via SQL. Di sandbox `/api/routes/geometry` & `/api/gapeka/running` menjawab 500 karena sandbox tak menjangkau `*.supabase.co` (bukan bug terbukti, tapi juga tidak terverifikasi) |
| Android low-end / jaringan lambat | Tidak mungkin di sandbox |
| Tes API otomatis (route handler) | Tidak ada tes otomatis khusus handler |
| Kontrol timeline & popup informasi kereta | Bukan lingkup 6b (6c) |

## 3. Temuan (bug & risiko)
**K1 — KRITIS: ukuran respons `/api/gapeka/running` (regresi 6b).** Benchmark sintetis setara Jawa (400 stasiun, 2.000 KA × 24 perhentian = 48.000 baris): 1.060 KA berjalan →
**3,3 MB JSON**, 889 ms di DB (anon+RLS). Penambahan `m`/`rev` per perhentian (uuid 36 karakter) menambah ±1,5 MB. Batas respons fungsi Vercel 4,5 MB; dengan batas 1.500 KA payload ±4,7 MB → **dapat gagal pada jam sibuk**, dan berat untuk jaringan lambat (Lite Mode tidak mengurangi payload).
**K2 — TINGGI: batas 1.500 KA diam-diam** (temuan H di audit 6a, belum diperbaiki): KA berurut nomor terbawah selalu menang; sisanya hilang tanpa tanda.
**T1 — TINGGI: pencocokan belum terbukti pada skala nyata.** Benchmark graf sintetis: 99 ribu ruas → 259 ms/pasangan (CPU saja). Belum terukur: unduh `tracks_in_bbox` per pasangan (bisa puluhan ribu fitur; batas 20.000 → `TRACKS_TRUNCATED` → `needs_review` tanpa path, tidak bisa disetujui). Pada jaringan padat, banyak pasangan bisa berakhir terpotong. Jumlah pasangan Jawa ≈ ribuan × ≤40 dtk/batch → perlu uji waktu total.
**D1 — SEDANG: fungsi admin dapat dieksekusi `anon`** (hak default PUBLIC). Aman secara fungsional (tes M22/M23: ditolak oleh pemeriksaan admin, error "permission denied for schema private"), tetapi bukan defense-in-depth; perlu `revoke execute … from public, anon`.
**D2 — SEDANG: invalidasi tidak lengkap.** Track baru hanya menggugurkan hasil yang belum `matched`; hasil `matched`/`approved` tidak digugurkan bila track paralel baru membuatnya ambigu. Stasiun baru berkoordinat memakai pemicu `geom` (OK), tetapi penambahan *stasiun* tak relevan.
**D3 — RENDAH: versi migrasi di database ≠ nama berkas repo** (database memberi cap waktu sendiri: `20261220234210`, …). Urutan sama; `supabase db push` dari repo akan melihat ketidakcocokan.
**D4 — RENDAH:** `bbox` untuk pasangan tanpa koordinat berupa poligon degenerat (tidak valid; tak merusak `st_intersects`, teruji). Sebaiknya NULL.
**D5 — RENDAH:** `gapeka_trip_route_status` ±132 ms pada 48 ribu perhentian (cukup; dipakai admin saja). Peringatan advisor: hanya indeks "belum dipakai" (INFO).
**S1 — Keamanan:** advisor keamanan 0 temuan; view `gapeka_trip_legs/route_status` invoker → mengikuti RLS (anon hanya dataset aktif, diverifikasi dari `pg_policies`); `route_match_geometries` tidak membocorkan rute non-usable (teruji, termasuk yang ditolak).
**Regresi 6a:** temuan A–F, I terselesaikan/berkurang (routing klien dihapus; cache graf tak ada; alasan gagal tersimpan; kebijakan koordinat tepercaya); **H belum**, G sebagian (rute per pasangan tersimpan, topologi simpul tidak), J tak terverifikasi. Tes 6a (`sim.test.ts`) tetap lulus; `route.ts` lama masih dipakai mesin server (tidak ada duplikasi graf klien lagi, tetapi `match.ts` memuat graf Dijkstra sendiri → duplikasi logika snap/Dijkstra, tech debt).

## 4. Hasil pengujian (dijalankan ulang untuk audit)
- `tsc`, `eslint`, `npm run build`: bersih. `npm test` (seluruh rantai): 0 gagal, termasuk `route-match` 26/26, `sim-legs` 13/13.
- SQL `route_matching.sql`: 32/32 PASS (integritas, RLS anon/admin, stale, review, view, running_trips).
- Kontrak payload mesin→`store_route_match`: 4/4 jenis hasil tersimpan; upsert tanpa duplikat.
- RLS/probe: rute admin tanpa login → 401 (GET & POST); `/api/routes/geometry?ids=x` → 400.
- Benchmark: lihat K1 dan T1.
- Chromium: simulasi (105 KA: valid mengikuti tikungan, tak-valid tak digambar, Lite 60 vs normal 102 marker) dan admin lulus (API di-mock).

## 5. Kualitas data
- Master stasiun v4.8: 1.070 baris, 784 berkoordinat; 286 tanpa koordinat, 175 koordinat ditahan (status tak tepercaya).
- GAPEKA Jawa: 466 kode stasiun; 435 cocok unik, 30 tak ada/ganda, 1 nama tak cocok (JIS/Jetis) → hanya 625/2.089 KA terimpor, 168 berkoordinat lengkap; 957 dari 6.345 ruas tanpa koordinat.
- **Kedundang (STN-0426)** koordinat hampir pasti homonim salah → 54 pasangan kecepatan mustahil (22 KA KDG↔YIA 16,9 km/5–6 mnt).
- Hari operasi & wilayah tidak ada di sumber PDF (default setiap hari, ditandai belum terverifikasi).

## 6. Rencana perbaikan (belum dikerjakan; menunggu persetujuan)
| # | Perbaikan | Menyelesaikan |
|---|---|---|
| P1 | Ringkas payload `running`: tabel stasiun & tabel ruas terpisah (indeks integer, nama/koordinat sekali), hanya KA dalam jendela waktu/bbox, batas eksplisit dengan `truncated` + hitungan; opsional gzip/paginasi per viewport | K1, K2 |
| P2 | `revoke execute … from public, anon` untuk RPC admin | D1 |
| P3 | Impor geometri rel (butuh file dari pemilik data) lalu jalankan pencocokan Jawa; kalibrasi ambang; ukur waktu total & kasus terpotong; bila perlu ambil track per koridor/tile atau sederhanakan | T1 |
| P4 | Invalidasi hasil `matched` bila ada track baru di sekitar path (cek ulang ambigu) | D2 |
| P5 | Sinkronkan nama berkas migrasi dengan versi DB (atau pakai CLI migrasi); `bbox` NULL untuk tanpa koordinat | D3, D4 |
| P6 | Tes API terotentikasi (mock klien Supabase atau proyek uji), lalu uji login nyata di lingkungan yang dapat menjangkau Supabase | tes API |
| P7 | Koreksi Kedundang & 30 kode stasiun dari pemilik data; terima PDF Sumatra, parser `-layout` | kualitas data, Sumatra |
| P8 | Gabungkan logika graf `sim/route.ts` & `routes/match.ts` | duplikasi |

## 7. Kesiapan Fase 6c
**Belum siap.** Gerbang yang harus dipenuhi: P1 (kritis), P3 (data rel + hasil nyata), P2, P6. Kontrol timeline dan popup kereta (6c) bergantung pada payload `running`
yang stabil, sehingga P1 harus lebih dulu.

## 8. Tindak lanjut (2026-12-21, sesudah persetujuan P1 & P2)
| Temuan | Status | Bukti |
|---|---|---|
| K1 payload `running` | **Diperbaiki** (migrasi `…080300`, `…080400`): format ringkas v2 | benchmark identik: 3.363 KB → **839 KB** (−75%); waktu DB 889 → **467 ms** (versi pertama v2 sempat 3,8 dtk karena subquery berkorelasi; diperbaiki dengan GROUP BY) |
| K2 batas diam-diam | **Diperbaiki**: batas 3000, `total` & `truncated` dikirim, UI menampilkan "Daftar dipotong server" | SQL B1: 3.100 KA → total 3100, truncated true, dikirim 3000 |
| D1 RPC admin dapat dieksekusi anon | **Diperbaiki** (`revoke … from public, anon`) | `has_function_privilege('anon')` = false untuk 6 RPC admin; authenticated tetap true |
Tes baru/diperbarui: `supabase/tests/running_compact.sql` (C1–C10 + B1: ruas usable/arah balik/ditolak/usang/needs_review, batas), `gapeka_running.sql` (R1–R6 disesuaikan v2; 7/7 PASS),
`sim-legs.test.ts` 21/21 (decoder v2, format lama ditolak), Chromium simulasi ulang dengan payload v2 (hasil sama; 10,6 KB vs 36 KB pada fixture uji). M28 di `route_matching.sql` dipindah ke `running_compact.sql`.
Catatan jujur: payload 839 KB masih besar untuk jaringan lambat (±150–250 KB bila gzip, tidak diukur); pemfilteran per viewport/jendela waktu belum dilakukan. Belum diperbaiki: T1 (data rel), D2, D3, D4, tes API terotentikasi, data/Sumatra, duplikasi graf.
