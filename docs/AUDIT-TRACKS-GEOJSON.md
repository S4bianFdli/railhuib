# Audit `railway_tracks_java_sumatra.geojson` + rencana integrasi (Tahap 1–3)

> **Status: HANYA AUDIT & RENCANA.** Tidak ada perubahan pada database production (trackka). Semua angka berasal dari analisis offline
> terhadap file (skrip di `scripts/tracks-audit/`). Implementasi dimulai setelah Anda menyetujui bagian 6 (keputusan).

## 1. Ringkasan file
| Item | Nilai |
|---|---|
| Ukuran / fitur | 11,8 MB / **17.741** fitur, semua `LineString`, 161.780 titik, total ≈ **13.964 km** |
| Bbox | lng 95,28–115,61, lat −8,65–5,58 (seluruh koordinat di dalam batas Indonesia) |
| Skema properti | seragam di semua fitur: `osm_id, railway, railway_group, name, name_en, name_bn, usage, service, gauge, electrified, operator, maxspeed, bridge, tunnel, length_km, railhub_region, source` |
| Sumber | satu nilai: "OpenStreetMap via GISGeeks Indonesia Railways GeoJSON" (turunan kedua; lisensi ODbL → atribusi © OpenStreetMap contributors wajib dipertahankan) |
| `osm_id` | integer, tidak ada yang kosong, **tidak ada duplikat** (17.741 unik) |
| `length_km` | ada di semua fitur; cocok dengan panjang hitung ulang (toleransi 5%) pada **100%** fitur |
| Geometri | tidak ada geometri kosong / <2 titik / koordinat non-numerik / titik berurutan kembar |

## 2. Klasifikasi
- `railway_group`: **operating 14.838** (8.174 km) · **inactive 2.747** (5.261 km) · **other 156** (506 km).
- `railway`: rail 13.924 · disused 1.191 · abandoned 1.102 · light_rail 517 · narrow_gauge 325 · razed 317 · platform 100 · construction 85 · subway 65 · proposed 52 · turntable 26 · no 16 · tram 5 · traverser 5 · lainnya 11.
- Operating **rail** (13.924): `service` kosong 8.882, siding 2.076, yard 1.924, crossover 816, spur 223, wye 3; `usage` main 8.517, kosong 4.614, branch 414, industrial 295, tourism 82, freight 1, test 1; gauge 1067 dominan, **1435 = 421** (Kereta Cepat/LRT).
- Wilayah: Jawa 14.140 · Sumatra 3.050 · **"Jawa-Sumatra boundary zone" 551** (nilai bukan wilayah sebenarnya).
- Atribut: `name` kosong 6.590 (216 di antaranya jalur utama operating), `operator` kosong 8.794, `maxspeed` kosong 7.900 (semua yang ada numerik), `electrified` ∈ {no 12.327, contact_line 2.499, rail 480, yes 57, kosong 2.378}, `bridge` ∈ {yes 3.717, viaduct 11, **"Yes" 1**}, `tunnel` ∈ {yes 102, building_passage 59, covered 42}.

## 3. Masalah data (perlu penanganan saat normalisasi)
| # | Temuan | Jumlah | Penanganan yang diusulkan |
|---|---|---|---|
| Q1 | `railhub_region` = "Jawa-Sumatra boundary zone" (lng 105,1–106,5; ternyata Banten/Lampung) | 551 | Turunkan wilayah dari geometri: lng < 105,9 → Sumatra (240), ≥ 105,9 → Jawa (311); 2 fitur melintang → ditandai `warning` (tinjau) |
| Q2 | OSM 573010068 "Surabaya - Banjarmasin", `railway=no`, vertex berjarak 6–280 km (rute feri, bukan rel) | 1 (+15 `railway=no` lain) | **Tolak** (`impossible_segment`), tetap di staging |
| Q3 | Segmen >5 km lain: OSM 908572747 `proposed` 8,3 km | 1 | Tetap kelompok inactive; tidak masuk graf |
| Q4 | Geometri identik pada dua `osm_id` berbeda (Bogor–Padalarang, Semarang–Cirebon, Tegal–Semarang–Brumbung) | 6 pasang (12 fitur) | `warning duplicate_geometry`; hanya `osm_id` terkecil yang `routable` |
| Q5 | Cincin tertutup (turntable, traverser, dsb.) | 39 (hanya 1 `rail`) | Bukan jalur lintasan: `other` tidak dipromosikan; 1 `rail` → warning |
| Q6 | Fitur sangat pendek (<2 m) | 6 | warning `tiny_segment` |
| Q7 | Nilai tidak baku: `bridge="Yes"`, `gauge="700;1067"` (8), operator beragam (40 variasi: "KAI", "PT. Kereta Api Indonesia (Persero)", …) | — | Normalisasi huruf; gauge ganda disimpan sebagai daftar mm; operator disimpan apa adanya + kolom kanonik |
| Q8 | `railway=platform/turntable/…` di grup "other" | 156 | Tidak dipromosikan ke tabel aktif |
| Q9 | Atribut kosong pada jalur utama (name 216, operator, maxspeed) | — | Dibiarkan NULL; **tidak diisi tebakan** |

## 4. Topologi & konektivitas (kunci untuk Route Engine)
Konektivitas hanya dianggap ada bila dua segmen **berbagi titik koordinat yang persis sama** (6 desimal) — itulah simpul OSM bersama, bukan kedekatan.
- Himpunan "dapat dilalui" yang diusulkan (`railway=rail`, `operating`, gauge 1067/kosong, `service` kosong/crossover, `usage` main/branch/kosong): **9.175 segmen, 6.180 km**.
- Komponen terhubung: **28**; empat besar = **Jawa 7.846 segmen / 4.616 km (satu jaringan utuh dari Merak sampai Banyuwangi)**, Sumatera bagian selatan (Lampung–Sumsel) 693 / 921 km, Aceh–Sumut 421 / 538 km, Sumbar 187 / 103 km; sisanya 24 pecahan kecil (1–2 segmen). Jawa dan Sumatra tidak tersambung (selat) — memang benar.
- **Celah-dekat** (ujung menggantung ≤15 m dari simpul komponen lain): 12 pada seluruh operating rail, 27 pada himpunan non-service. Ini **tidak otomatis disambung**; dicatat sebagai kandidat celah untuk ditinjau Admin.
- Ujung menggantung wajar (ujung jalur, jalur sidings/yard) tidak dianggap cacat.

## 5. Kecocokan awal dengan master stasiun (v4.8, analisis offline)
- Stasiun dengan koordinat **terpercaya** (kebijakan impor saat ini): 784 dari 1.070.
- Jarak ke segmen dapat-dilalui terdekat: **≤50 m: 588 · ≤150 m: 8 · ≤400 m: 6 · ≤1.000 m: 6 · >1.000 m/tidak ada: 176**. Dari 176 itu, 152 berstatus "Tidak beroperasi" (wajar: jalurnya nonaktif/tidak masuk set), 21 "Beroperasi" + 5 "Beroperasi terbatas" perlu tinjauan (mis. Arjasa 437 m).
- Stasiun ≤400 m menurut komponen: Jawa 471 · Sumsel-Lampung 72 · Aceh-Sumut 39 · Sumbar 19 · 1 pada pecahan kecil.
- **Kedekatan hanyalah kandidat tempel (snap) stasiun-ke-jalur.** Bukti konektivitas stasiun A–B tetap = ada lintasan di graf tervalidasi + urutan pada GAPEKA, dan sebaliknya tidak boleh diinferensi dari jarak.
- Catatan: stasiun yang belum ada di DB (DB kosong) — master stasiun harus diunggah lebih dulu.

## 6. Rencana skema (belum diterapkan) dan keputusan yang saya butuhkan
**Prinsip:** memakai struktur yang ada (`geographic_data_sources`, `geographic_import_batches`, `railway_tracks`, `railway_track_nodes`, `railway_route_matches`); tidak membuat tabel ganda; migrasi bersifat aditif (tanpa DROP).

1. **`railway_track_staging`** (baru): `batch_id → geographic_import_batches`, `osm_id bigint`, `raw_properties jsonb`, `geom geometry(LineString,4326)` (GIST), kolom ternormalisasi (`railway_class, railway_group, name, usage, service, gauge_mm int[], electrified, operator, operator_canonical, max_speed_kmh, bridge, tunnel, length_m, region`), `is_routable bool`, `validation_status ('pending','valid','warning','rejected')`, `issues text[]`, `promoted_at`, `promoted_track_id`, timestamp. Unik `(batch_id, osm_id)`; indeks pada status, region, group, `osm_id`. RLS: hanya Admin (baca/tulis); anon/authenticated lain tidak punya akses.
2. **Perluasan `railway_tracks`** (ALTER ADD COLUMN, nullable/berdefault — tidak merusak data/kode ada): atribut yang sama + `is_routable`, `staging_id`, `region`, indeks parsial untuk `is_routable`. Hanya baris **valid/warning-disetujui** yang dipromosikan oleh fungsi `promote_track_batch` (transaksi tunggal; batal total bila gagal).
3. **Atribusi & sumber**: satu baris `geographic_data_sources` (OSM/ODbL, turunan GISGeeks, nama file, hash SHA-256 file, tanggal impor) dirujuk semua baris.
4. **Penempelan stasiun** `railway_station_track_candidates` (baru): `station_id, track_id, snap_point, distance_m, component_id, status ('proposed','confirmed','rejected')`, evidence. Otomatis hanya mengusulkan; ≤50 m dan unik → `proposed-strong`; 50–150 m → tinjauan; >150 m → unresolved.
5. **Konektivitas**: pengisian `railway_track_nodes` dari simpul koordinat bersama (bukan kedekatan) + tabel kandidat celah (`railway_track_gaps`, ≤15 m, status review) — tidak pernah otomatis disambung.
6. **Route Engine**: pencocokan 6b (`railway_route_matches`) dipakai ulang; `tracks_in_bbox` ditambah filter `is_routable` + `validation` sehingga hanya segmen tervalidasi yang masuk graf; versi algoritma dinaikkan sehingga match lama menjadi stale.
7. **Impor**: file 11,8 MB melebihi batas body Vercel (4,5 MB) → pemotongan di peramban per ≤500 fitur lewat API Admin (server-side validation, transaksi per batch). Karena shell sandbox tidak bisa menjangkau Supabase, **impor dijalankan Anda lewat halaman Admin** (seperti stasiun), atau saya terapkan lewat tool Supabase per batch bila Anda mengizinkan.

### Keputusan untuk Anda
| # | Keputusan | Usulan saya |
|---|---|---|
| K1 | Yang dipromosikan ke tabel aktif | Hanya `operating` (semua jenis, `is_routable` menandai yang dilalui KA). `inactive` (2.747) & `other` (156) tetap di staging, tidak ditampilkan/diroute |
| K2 | Himpunan dapat-dilalui (`is_routable`) | `rail` + operating + gauge 1067/kosong + service kosong/crossover + usage main/branch/kosong. Tidak termasuk 1435 (Whoosh/LRT), yard/siding/spur, industrial/tourism |
| K3 | Wilayah | Turunkan dari geometri (batas lng 105,9), abaikan label "boundary zone" |
| K4 | Duplikat geometri | Satu `osm_id` terkecil dilalui, lainnya warning |
| K5 | Penerapan | Izinkan migrasi aditif ke trackka (tanpa DROP), atau Anda minta dulu migrasi ke cabang/branch terpisah |
| K6 | Master stasiun | Unggah master stasiun (v4.8) ke DB sebelum tahap penempelan (DB kini kosong) |

## 7. Status tahap
| Tahap | Status |
|---|---|
| 1 Audit file | ✅ selesai (analisis offline; angka di atas) |
| 2 Laporan | ✅ dokumen ini |
| 3 Rancangan skema | ✅ diusulkan (bagian 6), **belum diterapkan** |
| 4–9 Staging, normalisasi, stasiun, Route Engine, GAPEKA, animasi | ⏸ menunggu persetujuan K1–K6 |
