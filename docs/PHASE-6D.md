# Phase 6D — Performance & Reliability

> **Batas klaim.** Semua angka di bawah berasal dari **emulasi** (Chromium + emulasi mobile 360×740 DPR 2, CPU
> throttle CDP, jaringan lambat, GPU perangkat lunak SwiftShader, CPU sandbox). **Bukan** pengukuran di perangkat
> Android 2 GB/3 GB nyata. Performa perangkat nyata **belum terbukti**. Tidak ada perubahan production pada Phase 6D.
> Implementasi Phase 6a/6b/6c dipertahankan.

## 1. Perubahan

| Area | Perubahan |
|---|---|
| Render kereta | Semua kereta digambar sebagai satu layer lingkaran GeoJSON (GPU); `setData` hanya saat tanda tangan berubah. Penanda DOM berlabel dibatasi (normal 40, lite 0; kereta terpilih selalu berlabel). Batas titik: normal 400, lite 120. |
| Mode Lite | Tick 3 dtk (normal 1 dtk). Ambang memori otomatis `deviceMemory <= 4` (Chrome membulatkan 3 GB). |
| Bundel | Peta (maplibre ≈267 KB gzip) dimuat lazy (`map-loader.tsx`, `ssr:false`). |
| Daftar kereta | Baris `memo` dengan props primitif; `actions` stabil. |
| Jaringan | `getJson` dengan timeout 12 dtk + abort; backoff 5/10/20/40/60 dtk (hormati `Retry-After` ≤60 dtk) untuk window & geometri. |
| Tab tersembunyi | Tick berhenti saat `hidden`; lanjut + muat ulang dataset aktif saat terlihat. |
| Pergantian dataset | Cek `/api/gapeka/active` tiap 60 dtk; bila `public_id|activated_at` berubah, cache/penanda/pilihan direset tanpa reload. |
| Cache | Cache path tersusun dibatasi 3000; `stop()` membersihkan listener, timer, cache. |
| API | Timeout/koneksi DB (`57014, 53300, 53400, 57P03, 08006, 08001`) → **503 + Retry-After: 10** dengan pesan generik. Cache geometri rute 300+600 dtk → **60+60 dtk** (rute usang/ditolak tidak bertahan 5–15 menit). |

## 2. Benchmark (emulasi, 300 kereta, CPU 6×, 3G lambat)

| Metrik | Sebelum normal | Sesudah normal | Sebelum Lite | Sesudah Lite |
|---|---|---|---|---|
| CPU main-thread | 43% | 35–37% | 25% | 17–18% |
| Long task | 22 (maks 205 ms) | 31–36 (maks ~158 ms) | – | 5–9 (maks ≤146 ms) |
| FPS | 48 | 46–48 | 55 | 55–58 |
| Node DOM | – | 3536→2710 | – | 2792→2524 |
| Listener | – | 3508→1604 | – | 1748→1198 |

Peta kosong dengan 1 kereta ≈19% CPU pada 6× → Lite ≈ kondisi idle. Sisa beban mode normal (~17 poin) diduga
render/`setData` GL perangkat lunak; **belum terselesaikan**. Halaman interaktif ≈15 dtk pada emulasi CPU+jaringan
lambat (sebelum dan sesudah lazy-load; tidak diukur terpisah secara andal).

**Memori:** uji 30 dtk @600×: heap 10,4 → 10,5–10,8 MB; node DOM & listener tidak naik setelah GC (tidak ada kebocoran
terdeteksi pada durasi ini; belum diuji berjam-jam).

**Simulasi harian (Node):** klasifikasi 374 KA ≈ 1,5 ms/tick; graf nyata dibangun 140 ms; rute rata-rata 2,5 ms.

## 3. Uji keandalan otomatis (`scripts/browser/sim-6d.js`, 10/10 lulus)

Longtask maks 87 ms; tanpa pertumbuhan heap/listener; jeda membekukan & lanjut berjalan; reset ke 10:25:00;
tab tersembunyi CPU 0,1%; pulih setelah 2 kegagalan fetch window (300 kereta kembali berjalan); pergantian
dataset A→B terdeteksi tanpa reload; tidak ada galat JS tak tertangani (hanya noise jaringan tile).

## 4. Audit keamanan

- **Otorisasi:** semua route `/api/admin/*` memanggil `requireAdmin`/`requireRole`; resource kereta (formasi,
  livery, lokomotif, rolling stock) GET publik, PATCH/DELETE/POST lewat `requireRole("admin")` di `resources.ts`;
  stasiun/koneksi/formasi-unit memerlukan sesi. Perubahan peran hanya Admin.
- **Validasi input:** window (`s` 0..86399, `d` 0..6, bilangan bulat, `ahead` ≤21600, `back` ≤3600); geometri
  (1..100 UUID); bbox jalur (4 angka, min<max, hasil ≤3000, toleransi 0..0,05).
- **RLS (production, read-only):** 27 tabel `public`, semuanya RLS aktif dan berkebijakan.
- **Fungsi yang dapat dipanggil anon:** hanya `gapeka_running_trips`, `gapeka_trips_window`,
  `route_match_geometries`, `tracks_geojson` (semua SECURITY INVOKER → tunduk RLS). RPC admin tidak dapat dipanggil anon.
- **Advisor keamanan Supabase:** 0 temuan. Performance: hanya INFO `unused_index` (tabel masih kosong).
- **Secret:** bundel klien (`.next/static`) tidak memuat service-role/secret key (satu kecocokan hanyalah string
  pembanding awalan di pustaka Supabase); `.env.local` di-gitignore; klien server hanya memakai kunci publishable.
- **Kebocoran galat:** galat DB tak dikenal → 500 generik; timeout → 503 generik (diuji).

Catatan: tidak ada rate limiting aplikasi; endpoint publik mengandalkan cache CDN (30–300 dtk) dan batas ukuran
parameter. Pertimbangkan Vercel Firewall/rate limit sebelum rilis publik (tidak diubah pada fase ini).

## 5. Hasil tes otomatis (akhir Phase 6D)

`tsc` bersih · eslint 0 error (5 warning lama) · `npm run build` OK · `npm test` seluruh rangkaian lulus
(termasuk route-engine 42/42, sim-legs 22/22, sim-reliability 8/8) · `sim-6c.js` 29/29 · `sim-6d.js` 10/10 ·
DB replika dengan data nyata: tracks-pipeline 44/44, stations-vs-tracks 6/6, route-engine 44/44, sim-real 35/35.

## 6. Bug ditemukan & diperbaiki

- Cache geometri CDN terlalu lama untuk rute yang ditolak/usang (→ 60+60 dtk).
- Timeout DB menghasilkan 500 generik tanpa petunjuk coba-ulang (→ 503 + Retry-After).
- Fetch tanpa timeout/backoff: badai permintaan saat API gagal (→ timeout + backoff).
- Dataset yang diaktifkan saat peta terbuka tidak terdeteksi (→ cek 60 dtk + reset).
- Tick tetap berjalan di tab tersembunyi (→ berhenti).
- Pembaruan DOM penanda setiap tick (→ hanya saat berubah; GPU layer).
- Bundel peta dimuat di halaman awal (→ lazy).

## 7. Keterbatasan yang diketahui

- Android 2 GB/3 GB nyata, GPU nyata, dan jaringan seluler nyata **tidak diuji**.
- Sisa overhead CPU mode normal belum dijelaskan; Lite disarankan untuk perangkat rendah (otomatis bila memori ≤4 GB).
- Arah/orientasi kereta (panah) belum ada; hanya lingkaran.
- Cache geometri bisa usang hingga ~2 menit; window hingga ~90 dtk.
- GAPEKA Sumatra belum ada; 27 kode stasiun GAPEKA tidak terpetakan; ~1.999 stasiun lewat dilewati
  (stasiun belum ada di master).
- Production belum berisi stasiun/jalur/GAPEKA; routing dan RPC pada data nyata Supabase (JWT PostgREST,
  statement_timeout ≈8 dtk) **belum diverifikasi**; replika PGlite ≠ Supabase.
- Uji ujung-ke-ujung API/UI di production memerlukan login admin pengguna.
