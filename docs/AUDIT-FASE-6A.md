# Audit Fase 6a (Schedule-Based Simulation) — 2026-12-20

Cakupan: branch `phase-3-geographic` (commit `7d7d9af`), migrasi `…070000`, `src/lib/sim/*`, `src/app/map/sim-controller.ts`, API `/api/gapeka/running`, integrasi tab Kereta.

## Terverifikasi dengan menjalankan
- `tsc`, eslint, `npm test` (seluruh rantai), `npm run build`: lulus. Advisor keamanan Supabase: kosong; performa: hanya INFO "unused index" (wajar, tabel kosong).
- RPC `gapeka_running_trips`: 6 skenario SQL lulus (hari operasi, lewat tengah malam, koordinat null); aman (security invoker, RLS membatasi dataset aktif).
- Tolok ukur mesin rute (graf sintetis ±150 ribu ruas): bangun graf ≈250 ms; satu resolusi segmen ≈6 ms di mesin ini (perangkat rendah diperkirakan 4–10× lebih lambat).

## Temuan (dari kode + tolok ukur)
| # | Temuan | Dampak |
|---|---|---|
| A | `tick()` meresolusi rute SINKRON di thread utama dan melakukannya untuk SEMUA kereta berjalan, termasuk yang di luar layar (pemeriksaan viewport sesudah resolusi) | 250 segmen baru ≈1,6 dtk beku di mesin ini; bisa >10 dtk di perangkat rendah |
| B | Setiap potongan jalur baru memicu `buildGraph` ulang seluruhnya dan `segCache.clear()`; `lines`/`trackIds` tidak pernah dibuang | badai resolusi ulang setiap geser peta; memori tumbuh tanpa batas |
| C | `tracks_geojson` membatasi 3.000 fitur tanpa memberi tahu klien | graf terpotong → "tidak ada rute" palsu, tak terbedakan dari jalur memang tidak ada |
| D | Graf hanya berisi jalur dalam kotak pandang | ruas panjang (KA jarak jauh) secara struktural tidak bisa diresolusi walau jalur ada → alasan utama perlu rute tersimpan di server |
| E | `setSim` dengan objek baru tiap detik | render ulang panel tiap detik |
| F | Alasan kegagalan (NO_PATH/NOT_ON_TRACK/…) dihitung tapi tidak dicatat/ditampilkan per rute | belum memenuhi "catat alasan kegagalan" |
| G | Tabel `railway_tracks` hanya potongan way OSM; `railway_track_nodes`, `from/to_station_id` tidak terisi; `railway_network_connections` kosong tanpa UI admin | tidak ada topologi di database |
| H | RPC memotong diam-diam di 1.500 perjalanan; endpoint publik tanpa rate limit | risiko kecil; tambahkan sinyal pemotongan |
| I | Koordinat stasiun `unverified` dipakai sebagai jangkar simulasi | harus tampak di validasi pemetaan |
| J | Belum pernah diuji dengan jalur OSM nyata | kualitas sambungan way belum diketahui |

## Berkas data baru
- Master stasiun v4.8 (`railhub_master_stasiun…audit_nonaktif11`): dikenali importer TrackKA, 1.070 baris, 0 ditolak; koordinat terpercaya tetap 604 (`cocok_nama_tepat`). 351 stasiun lain berkoordinat tetapi berstatus lain (15 jenis); perlu keputusan kebijakan kepercayaan.
- Teks jadwal Sumatra: ekstraksi non-`-layout` tanpa pemisah halaman; tabel mendahului judul sehingga parser saat ini salah (179 judul, 21 baris tanpa KA, 80 KA dibuang). Diperlukan PDF/`pdftotext -layout`.
- PDF Jawa yang dikirim ulang identik (SHA-256 sama) dengan sebelumnya.
