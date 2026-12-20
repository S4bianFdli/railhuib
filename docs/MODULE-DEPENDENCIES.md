# RailHub — Peta Dependensi Modul & Audit Struktur Database

Diperbarui: 2026-12-20. Dokumen perencanaan; **tidak ada implementasi Phase 12–15**. Setiap tabel "baru" di bawah masih usulan dan wajib diaudit ulang terhadap skema terbaru sebelum dibuat.

## 1. Graf dependensi

```
Phase 2 Foundation (auth, role, RLS, audit) ──┬─ R2 Storage* ─┬─────────────► Phase 5 batch PDF / Phase 8 lampiran / Phase 9 foto
                                              │               └─ Worker/antrean*
Phase 3 Stasiun + jalur ──► Phase 6b rute tersimpan ──► Phase 6 simulasi ──► Phase 12 peta jaringan ──► Phase 14 Atlas
Phase 4 Sarana (LOC/RS/LIV/FRM) ──► Phase 9 galeri ──► Phase 12 KRL rolling stock ─► Phase 13 KLB formasi/lokomotif
Phase 5 GAPEKA aktif ──► Phase 6 ──► Phase 10 bot ──► Phase 12 jadwal/Station Board ──► Phase 14 Live Board
Phase 7 Sensus ──► Phase 8 Inbox ──► model sumber & verifikasi bersama ──► Phase 9, 13, 14 (Sightings)
Phase 9 moderasi/pelaporan ──► Phase 13 laporan, Phase 14 Sightings
Phase 11 Final Testing ══GERBANG══► Phase 12, 13, 14 ──► Phase 15 integrasi
                                          (* belum ada; lihat §6)
```

| Modul | Bergantung pada | Dipakai oleh |
| --- | --- | --- |
| Stasiun `STA-` (`railway_stations`) | — | semua modul |
| Jalur & konektivitas | stasiun | 6b, 12 (peta), 14 (Atlas) |
| Rute tersimpan (6b) | stasiun berkoordinat, jalur, GAPEKA aktif | simulasi, 12 (jaringan), 14 (Atlas/Live Board) |
| GAPEKA aktif `GPK-` | stasiun | simulasi, bot, 12, 14 |
| Sarana `LOC-/RS-/LIV-/FRM-` | — | 9, 12, 13, 14 |
| Sumber & verifikasi bersama | 7–8 | 9, 12 (alerts), 13, 14 |
| Galeri/foto | R2, sarana, moderasi | 12 (galeri KRL), 13 (galeri KLB), 14 (Rolling Stock ID) |
| KRL | stasiun, jalur, GAPEKA, 6b, formasi, foto | 14 |
| KLB | stasiun, sarana, sumber/verifikasi, foto | 14 (Timeline, Search) |
| Sightings | akun, moderasi, sarana, stasiun | 13 (bukti pendukung saja), 14 |
| Pencarian terpadu | semua entitas ber-ID publik | semua |

## 2. Identitas data (satu sistem, tidak duplikat)

ID publik yang sudah ada: `STA-` stasiun, `LOC-` lokomotif, `RS-` sarana, `LIV-` livery, `FRM-` formasi, `GPK-` versi GAPEKA. Aturan: setiap entitas baru memakai prefiks ID publik yang unik dan **merujuk entitas lama lewat foreign key, tidak menyalin atribut**. Usulan prefiks (belum dibuat): `PHO-` foto, `ALB-` album, `KLB-` perjalanan KLB, `SGT-` sighting, `SRS-` seri, `ALR-` peringatan layanan, `LIN-` lintas/jalur layanan.

Nomor lokomotif/sarana dinormalisasi lewat `private.norm_number` (indeks unik); pencarian Rolling Stock ID memakai kolom ini, bukan teks mentah.

## 3. Audit: yang sudah ada vs kebutuhan modul

| Kebutuhan | Sudah ada | Celah → usulan (non-destruktif) |
| --- | --- | --- |
| Seri lokomotif/halaman seri | `locomotives.class` (teks bebas) | Tidak ada entitas seri/spesifikasi bersumber → tabel seri (`SRS-`), `class` dimigrasi bertahap, kolom lama dipertahankan |
| Nomor unit | `locomotives`, `rolling_stock_units` (nomor unik ternormalisasi) | cukup |
| Riwayat livery per unit | `livery_id` tunggal | riwayat livery (unit, livery, dari/sampai, sumber) |
| Riwayat informasi unit | trigger riwayat generik Phase 4a | cukup untuk audit; "riwayat informasi bersumber" memakai model sumber bersama |
| Rangkaian/formasi | `train_formations`, `train_formation_units` | KRL/KLB memakai tabel yang sama (kategori/penanda), bukan tabel baru |
| Foto (seri/unit/rangkaian/livery/umum) | — | `photos` generik + tabel tautan subjek (tepat satu FK terisi), bukan `locomotive_photos` per jenis |
| Fotografer, album, koleksi | — | `photographers`, `photo_albums`, item album; koleksi = album berpemilik |
| Izin/atribusi foto | — | `photo_permissions` (pemegang hak, lisensi, status, pencabutan + riwayat) |
| Moderasi/pelaporan | — | satu `content_reports` generik (foto, sighting, KLB, komentar), bukan satu per modul |
| Stasiun, jalur, graf | `railway_stations/tracks/track_nodes/network_connections` | node & `from/to_station` belum terisi; 6b melengkapi |
| Rute tersimpan | — (Phase 6b) | `railway_route_matches` (+ segmen), status matched/partially_matched/unmatched/needs_review |
| Jadwal | `gapeka_trips/trip_stops` (aktif/versi) | **hari operasi tidak ada di sumber** (default 127 = "semua hari", tidak diverifikasi) |
| Lintas/jalur layanan KRL | `gapeka_trips.train_name`, judul "Lintas Pelayanan" | tabel lintas layanan (urutan stasiun) bersumber GAPEKA + tinjauan admin |
| Station Board | GAPEKA + stasiun | tanpa tabel baru; tampilan jadwal. Status aktual hanya bila ada sumber valid |
| Peringatan layanan | — | `service_alerts` (sumber, waktu terbit, waktu pembaruan, berlaku sampai); manual admin bersumber |
| KLB | — | `klb_runs` + urutan stasiun + tautan LOC/FRM + `record_class` (resmi/historis/komunitas) + status verifikasi |
| Sighting | — | `sightings` (waktu & lokasi dari pengguna, tidak diverifikasi otomatis); relasi ke KLB hanya sebagai bukti pendukung |
| Timeline | `geographic_change_history`, `audit_logs`, trigger riwayat sarana | pandangan (view) di atas riwayat; tabel peristiwa terpisah hanya bila terbukti perlu |
| Pencarian terpadu | pencarian per jenis (trigram stasiun, nomor ternormalisasi) | indeks pencarian bersama (tipe, id, ID publik, label, teks); dibangun bertahap sejak Phase 9, bukan baru di 14 |
| Sumber & verifikasi | `verification_status` (unverified/community_assessed/verified/unresolved), `source_reference` teks, `geographic_data_sources` | sumber dasar dua gaya (teks vs tabel) → entitas sumber bersama dirancang di Phase 7 (spesifikasi sudah mencantumkan `census_sources/information_sources`) |
| Audit log | `audit_logs`, `geographic_change_history` | modul baru wajib memanggil pola trigger yang sama |

## 4. Peta modul ekspansi ↔ spesifikasi awal

| Spesifikasi awal (Website Modules) | Fase |
| --- | --- |
| 2 Railway Map, 3 Railway Animation | 3 / 6 |
| 4 GAPEKA Schedules | 5 |
| 5 Estimated Live Tracking | 14 (Live Board). Posisi "aktual" hanya bila ada data posisi valid; sekarang tidak ada |
| 6 Station Boards, 7 Route Map | 12 |
| 8 KLB Center, 15 Special Train Database | 13 |
| 9–10 Sensus, Inbox | 7–8 |
| 11–17 Database sarana | 4 (+ 9 untuk galeri) |
| 18 Gallery, 19 RF Community, 20–23 | 9 |
| 24 Train Simulator | terpisah dari simulasi jadwal nyata; belum dijadwalkan |

## 5. Hak akses (satu sistem role)

Tetap tiga role: `user`, `contributor`, `admin`; hanya admin mengubah role; semua pemeriksaan di server + RLS.
Pola per modul: **baca publik** hanya data berstatus publik/terverifikasi sesuai aturan modul; **kontribusi** (foto, sighting, laporan, usulan) oleh user/contributor masuk antrean moderasi; **publikasi/verifikasi/penghapusan** oleh admin. Fungsi security-definer hanya di skema `private`; kebijakan campuran anon/authenticated dipisah (pelajaran migrasi GAPEKA `060100`).

## 6. Prasyarat lintas-modul yang belum ada

1. **Cloudflare R2** (foto, lampiran, PDF) — kredensial + CORS; unggahan besar langsung dari browser (presigned/multipart).
2. **Worker/antrean** untuk PDF/OCR/AI/pembuatan indeks — lokasi eksekusi (Pterodactyl?) belum diputuskan.
3. **Model sumber & verifikasi bersama** (Phase 7).
4. **Moderasi & pelaporan generik** (Phase 9).
5. **Indeks pencarian bersama** (mulai Phase 9).
6. **Kalender operasi** dan **sumber status aktual** (keterlambatan, gangguan) — tidak ada pada data yang dimiliki; modul yang memerlukannya hanya menampilkan jadwal + keterangan "tidak diketahui".

## 7. Risiko dan batas klaim

- Jangan menyebut data KRL/KLB/foto "resmi" tanpa sumber yang mendukung; kolom kelas informasi dan status verifikasi wajib.
- Station Board/Live Board dari jadwal harus berlabel "jadwal"; status "Terlambat" hanya dengan sumber keterlambatan aktual yang valid.
- Rute/jaringan KRL hanya untuk jalur yang sudah `matched` pada 6b.
- Foto pihak ketiga: izin tercatat sebelum tampil publik; pencabutan menyembunyikan dan menyimpan riwayat.
- Tidak ada Phase 12–15 yang dimulai sebelum Phase 11 lulus; perubahan skema ekspansi memerlukan audit dependensi ulang.
