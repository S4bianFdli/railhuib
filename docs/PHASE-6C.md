# Phase 6c — Integrasi Simulasi Data Nyata (Schedule-Based Simulation)

> **Status jujur:** kode & antarmuka selesai dan lulus uji sintetis di sandbox. **Integrasi data nyata BELUM terbukti**: database trackka
> saat ini kosong (0 stasiun, 0 jalur, 0 GAPEKA, 0 pencocokan rute) dan gerbang P3 audit 6b (geometri rel nyata) belum terpenuhi.
> Sumatra belum terintegrasi (butuh PDF/teks `-layout`). Semua uji Jawa/Sumatra di bawah memakai data **sintetis**.
> Simulasi = jadwal GAPEKA, **bukan GPS**. Tidak ada status "terlambat" (tidak ada sumber keterlambatan aktual).

## Arsitektur
- **DB**: `gapeka_trips_window(p_now_s, p_dow, p_ahead_s, p_back_s)` (migrasi `trips_window`). Mengembalikan perjalanan dataset AKTIF yang
  tumpang-tindih dengan jendela `[sekarang-back, sekarang+ahead]`, termasuk lintas tengah malam (tiga basis hari layanan: kemarin +86400,
  hari ini 0, besok −86400, dengan hari operasi yang sesuai). Batas: ahead ≤ 21600 s, back ≤ 3600 s, ≤ 3000 perjalanan (`truncated` bila lebih).
  `gapeka_running_trips` lama dipertahankan (belum dihapus; penghapusan menunggu persetujuan pengguna).
- **API**: `GET /api/gapeka/window?s&d&ahead&back` (publik, cache 30 s). Payload v2 + `b` (basis) dan `r` (wilayah) per perjalanan.
- **Klien (modul murni, teruji)**: `src/lib/sim/clock.ts` (SimClock: play/pause/kecepatan/lompat waktu/live, helper WIB),
  `state.ts` (`classifyTrain`), `filter.ts` (pencarian, filter, urutan, kunci instans, deteksi nomor KA ganda serentak).
- **Controller** (`src/app/map/sim-controller.ts`): satu jam simulasi untuk semua kereta; jendela perjalanan dimuat ulang bila waktu keluar jendela
  (lebar maju = kecepatan×120 s, min 30 menit, maks 6 jam); instans dikunci `idPerjalanan@awalHariLayanan` (tak ada entitas ganda);
  KA yang belum berangkat/sudah selesai tidak dihitung ulang tiap tik; geometri hanya diminta untuk KA di sekitar layar atau KA terpilih;
  Mode Lite, batas marker, dan cache geometri 6b dipertahankan.

## Status kereta
| Status | Aturan |
|---|---|
| Terjadwal | waktu simulasi sebelum keberangkatan pertama |
| Di stasiun | dalam rentang tiba–berangkat; koordinat ada dan ≥1 ruas di sebelahnya tervalidasi |
| Dalam perjalanan | di antara dua perhentian; semua ruas punya geometri tersimpan tervalidasi; posisi = interpolasi waktu sepanjang geometri |
| Selesai | setelah tiba di tujuan akhir |
| Rute belum terselesaikan | koordinat stasiun kosong / ruas belum dicocokkan / geometri tak usable — **tidak digambar, tanpa garis pengganti**, alasan ditampilkan |
| Data tidak tersedia | <2 perhentian berwaktu, tidak ada dataset aktif, atau tanggal di luar masa berlaku dataset |

## UI (tab Kereta)
Tanggal & jam simulasi (WIB) + Terapkan, Putar/Jeda, kecepatan 1×/10×/60×/300×, tombol Sekarang; pencarian (nomor, nama, asal/tujuan, nama stasiun);
filter status/kategori/wilayah; daftar (maks 50 + hitungan); kartu detail (asal/tujuan, stasiun sebelumnya/berikutnya + waktu, status + alasan,
rute lengkap di peta hanya dari ruas tervalidasi, keterangan sumber GAPEKA & bukan GPS). Klik marker juga memilih KA.

## Hasil uji (sandbox, data sintetis)
- Unit `scripts/tests/sim-6c.test.ts`: **41/41** (sinkron jam, WIB, jeda/lanjut/kecepatan, status: terjadwal/di stasiun/dalam perjalanan/selesai/
  rute belum terselesaikan/data tidak tersedia, 30 perhentian, lintas tengah malam, masa berlaku dataset, filter, dedupe, nomor ganda).
- SQL `supabase/tests/trips_window.sql`: W1a–W7 **semua PASS** (jendela depan/belakang, lintas tengah malam, hari operasi, klem 6 jam, kunci `r`); DB dibersihkan lagi (0 baris).
- Chromium `scripts/browser/sim-6c.js` (API di-mock): **29/29** — atur tanggal/jam, jeda, 60× (≈4 mnt simulasi per 4 dtk nyata), dua KA satu jalur
  di posisi berbeda, KA tanpa rute tak digambar + alasan, rute lengkap, cari/filter, "Sumatra" sintetis, lintas tengah malam, di luar masa berlaku, tombol Sekarang.
- `tsc`, `eslint`, `npm test`, `npm run build` bersih.

## Bug yang ditemukan lewat uji
Rekursi tak terbatas `drawRoute` ↔ `fetchGeoms` saat geometri masih dimuat (halaman macet) — diperbaiki (early return bila tak ada ID baru).

## Belum / batasan
- Data nyata: butuh GeoJSON jalur rel, unggah stasiun & GAPEKA ke DB, jalankan pencocokan rute (6b) — lalu uji ulang dengan data itu.
- Sumatra: PDF/teks `-layout` belum ada; koordinat Kedundang (STN-0426) salah; 30 kode stasiun GAPEKA belum terpetakan.
- Pencarian hanya mencakup KA pada jendela waktu yang dimuat (bukan seluruh dataset).
- Uji pengguna masuk/API terautentikasi dan Android low-end tidak dapat dilakukan di sandbox.
- Payload jendela belum difilter per viewport.
