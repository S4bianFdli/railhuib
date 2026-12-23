# Railway Route Engine (Phase 6B-3)

Status: **lulus tes di replika lokal; migrasi diterapkan ke production trackka (aditif, 2026-12-23, atas persetujuan user). Data jalur BELUM dipromosikan ke production, jadi uji data nyata di Supabase belum mungkin.**

## Prinsip
- Graf dibangun dari segmen `is_routable` (validated, hasil pipeline), satu graf per jaringan (`network` = gauge + kelas infrastruktur). Saat ini seluruhnya `conventional_1067`.
- Simpul = koordinat **identik**. Tidak pernah menyambung karena berdekatan. Celah ≤15 m hanya dicatat sebagai kandidat; hanya tautan yang dikonfirmasi Admin (dengan alasan ≥5 karakter) yang masuk graf, dan hanya jika ≤30 m dan satu jaringan.
- ID stasiun = `public_id` master (`STA-xxxx`). Setiap hasil menyimpan jaringan, versi dataset, algoritma (`railhub-route-engine/2`), parameter.
- Tidak ada garis lurus / geometri buatan: path hanya berisi simpul sumber (disederhanakan ≤2 m). Tidak tersambung → `unmatched` (NO_PATH / DISCONNECTED_COMPONENTS / NETWORK_MISMATCH); mencurigakan (memutar >2,5×, ambigu) → `needs_review`. UI menyebutnya **Unresolved Route**.
- Alternatif: penalti tepi + pemangkasan elips; AMBIGUOUS bila alternatif ≤1,25× dan menyimpang ≥25% pada pemisahan 80 m.
- Kinerja: CSR adjacency, indeks grid, A*, cek komponen sebelum pencarian, LRU cache (kunci memuat koordinat, jaringan, versi dataset), graf di-cache per versi snapshot dan dimuat berhalaman (keyset).

## File
- `src/lib/routes/engine.ts`, `graph-loader.ts` (match.ts lama dibiarkan untuk kompatibilitas Phase 6a)
- Migrasi (aditif, hanya replika): `supabase/migrations/20261223000000_route_engine.sql` — kolom baru `railway_route_matches` (resolution, network, network_version, detail, alternatives, link_ids), `railway_track_gap_candidates` (point_b, review_*), fungsi admin `route_network_snapshot`, `route_graph_tracks`, `route_network_links`, `list_gap_candidates`, `review_gap_candidate`, serta `tracks_in_bbox` & `store_route_match` diperbarui. Semua admin-only, anon dicabut.
- API: `/api/admin/routes/match`, `/query`, `/connectivity`. UI: `/admin/routes/connectivity`.
- Tes: `scripts/tests/route-engine.test.ts` (sintetik, ada di `npm test`), `scripts/db-tests/route-engine.mts` (data nyata di replika, manual dengan `TRACKS_GEOJSON` & `STATIONS_JSON`).

## Hasil tes
| Tes | Hasil |
|---|---|
| Sintetik: S2S, multi-segmen, terputus (celah 1 m & 22 m), geometri duplikat, pemisahan gauge, rute tak valid, alternatif, rel ganda paralel, tautan admin, cache/versi, perf grid 200×200 | 42/42 |
| Data nyata replika, 44/44 (termasuk integrasi animasi: `route_match_geometries` hanya menyajikan hasil matched usable; 8.971 jalur, 57.937 simpul, 4 komponen, 673 pasangan stasiun, stasiun bernama Merak/Tanjungkarang/Cilegon/Kertapati, tautan celah dengan sisi B terpromosi) | 44/44 |
| Supabase trackka nyata: 7 fungsi ada, search_path terkunci, anon tanpa EXECUTE, non-admin ditolak (`route_network_snapshot` → 42501), kolom baru ada, tabel tetap 0 baris; advisor keamanan 0 temuan, performa hanya INFO unused_index | lulus |
| `npm test` penuh, `tracks-pipeline` 44/44, `stations-vs-tracks` 6/6, tsc, eslint (0 error), `next build` | lulus |

Kinerja (data nyata, WASM/Node): bangun graf 140 ms; rute rata-rata 2,5 ms, p95 7,3 ms, maks 23 ms (dengan alternatif, tanpa cache); cache 751 ms → 1,3 ms untuk 300 pasangan. Hasil 673 pasangan tetangga: matched 621, needs_review 40, unmatched 12.

## Belum diverifikasi / batasan
- Di Supabase nyata hanya kontrak/keamanan fungsi yang teruji; routing atas data jalur nyata, PostgREST+JWT admin, dan timeout 8 s baru bisa diuji setelah jalur dipromosikan (butuh persetujuan).
- Penggabungan dua komponen oleh tautan Admin hanya terbukti pada data sintetik; pada data nyata kandidat yang diuji berada di komponen yang sama (tautan masuk graf dan dilewati rute, komponen tidak bertambah).
- Merak/Bakauheni dan Yogyakarta–Lempuyangan tidak ada di master replika; pemisahan Jawa–Sumatra diuji dengan Merak↔Tanjungkarang (NO_PATH).
- API & UI belum diuji end-to-end (hanya tsc/eslint/build). Animasi/GAPEKA membaca `railway_route_matches` lewat `route_match_geometries`/`gapeka_trip_legs` (tak berubah); hasil engine v2 masuk tabel yang sama sehingga kompatibel (teruji di replika). Penyambungan data GAPEKA Jawa/Sumatra nyata (stage 8) belum.
- Replika PGlite ≠ Supabase.
