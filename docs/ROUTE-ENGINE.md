# Railway Route Engine (Phase 6B-3)

Status: **diimplementasikan & lulus tes di replika lokal. BELUM diterapkan ke production trackka. BELUM diuji di Supabase nyata.**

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
| Data nyata replika (8.971 jalur, 57.937 simpul, 4 komponen, 673 pasangan stasiun) | 35/35 |
| `npm test` penuh, `tracks-pipeline` 44/44, `stations-vs-tracks` 6/6, tsc, eslint (0 error), `next build` | lulus |

Kinerja (data nyata, WASM/Node): bangun graf 140 ms; rute rata-rata 2,5 ms, p95 7,3 ms, maks 23 ms (dengan alternatif, tanpa cache); cache 751 ms → 1,3 ms untuk 300 pasangan. Hasil 673 pasangan tetangga: matched 621, needs_review 40, unmatched 12.

## Belum diverifikasi / batasan
- Belum di Supabase nyata (PostgREST, JWT, timeout 8 s, advisor). Migrasi route engine **belum** diterapkan ke production.
- Tautan celah yang dikonfirmasi pada data nyata: kandidat yang diuji sisi B-nya tidak routable sehingga dilewati (`skippedLinks`); perilaku tautan diuji penuh hanya pada data sintetik.
- Pemisahan Jawa–Sumatra diuji lewat komponen graf (4 komponen), bukan dengan stasiun bernama (Merak/Bakauheni tidak ada di replika).
- API & UI belum diuji end-to-end; integrasi GAPEKA/animasi dengan engine baru belum dikerjakan.
- Replika PGlite ≠ Supabase.
