# RailHub — Connecting Railway Information

Platform informasi perkeretaapian Indonesia dan komunitas Railfans.
Next.js 16 · React 19 · TypeScript · Supabase (PostgreSQL, Auth, RLS, PostGIS).

> **Status: Phase 2 selesai; Phase 3a (skema + API geografis) dan 3b (impor stasiun via unggah) selesai dan diuji di level DB/parser; alur HTTP→DB belum diuji end-to-end.** Peta, impor data OSM,
> GAPEKA, sensus, bot WhatsApp belum dibuat. Lihat roadmap di bawah. Jangan menganggap fitur aktif sebelum terverifikasi.

## Yang sudah ada

| Area | Isi | Status uji |
| --- | --- | --- |
| Database | `profiles`, `user_roles`, `audit_logs`, enum `app_role`, PostGIS 3.3.7 | Diuji (17 skenario SQL) |
| Role | Hanya `user`, `contributor`, `admin`. Akun baru otomatis `user`. Hanya admin yang boleh mengubah role | Diuji di level database |
| Keamanan DB | RLS + grant kolom + trigger guard (admin terakhir) + audit otomatis perubahan role | Diuji; advisor keamanan Supabase bersih |
| Backend | `proxy.ts` (refresh sesi), `lib/auth/rbac.ts` (`requireRole`), `GET /api/health`, `GET /api/me`, `PATCH /api/admin/users/[id]/role` | Build, type-check, lint lulus. Respons 401 tanpa login terverifikasi. Jalur login→database **belum diuji end-to-end** |
| Geografis (DB) | `railway_stations` (Point 4326, ID publik `STA-0001`), `railway_tracks` (MultiLineString), `railway_track_nodes`, `railway_network_connections` (graf), `geographic_data_sources`, `geographic_import_batches`, `geographic_change_history`; GiST + trigram index | Diuji (22 skenario SQL, `supabase/tests/geographic.sql`) |
| Geografis (API) | `GET/POST /api/stations`, `GET/PATCH /api/stations/[id]` (UUID atau `STA-xxxx`); POST menolak kandidat duplikat (409) kecuali `confirmNotDuplicate` | Build + 14 cek validasi lulus; **belum diuji lewat HTTP ke database** |
| UI | Halaman beranda berisi status pengembangan | Build lulus |

**Data geografis masih kosong.** Tidak ada stasiun, koordinat, atau geometri rel; semuanya harus
diimpor dari sumber nyata (mis. OSM, ODbL) dengan sumber tercatat. Koordinat stasiun boleh `NULL`
(= belum diketahui) dan konektivitas tanpa geometri berstatus `unresolved`; jangan diisi tebakan.
Database menolak koordinat di luar Indonesia (mencegah lat/lng tertukar).

Yang **belum** ada: halaman login/daftar, peta (MapLibre/OSM), impor OSM, editor peta admin,
Cloudflare R2, worker/antrean, Phase 4 ke atas, notifikasi, deployment ke Vercel.

## Setup lokal

```bash
npm install
cp .env.example .env.local   # isi URL dan publishable key Supabase
npm run dev
```

Kunci yang dipakai di browser hanya `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (aman; keamanan dijaga RLS).
Jangan pernah memberi prefix `NEXT_PUBLIC_` pada secret.

## Database

Migrasi ada di `supabase/migrations/` dan harus diterapkan berurutan.
Skrip uji keamanan ada di `supabase/tests/foundation_rls.sql` (rollback otomatis).

### Menjadikan admin pertama (bootstrap)

Karena hanya admin yang bisa mengubah role, admin pertama ditetapkan **sekali** lewat SQL Editor
Supabase (berjalan sebagai `postgres`, melewati RLS). Daftar dulu lewat Auth, lalu:

```sql
update public.user_roles
set role = 'admin'
where user_id = (select id from auth.users where email = 'EMAIL_ANDA');
```

### Lapisan pertahanan perubahan role

1. `requireRole("admin")` di route handler (backend).
2. RLS: update `user_roles` hanya jika `private.is_admin()`.
3. Grant kolom: klien hanya boleh meng-update kolom `role`.
4. Trigger `guard`: `user_id` immutable, admin terakhir tidak bisa diturunkan.
5. Trigger `audit`: setiap perubahan role tercatat di `audit_logs` (actor, sebelum, sesudah).

Menyembunyikan tombol di frontend **bukan** mekanisme keamanan.

## Catatan teknis

- Next.js 16: `middleware` bernama `proxy.ts`; `cookies()` dan `params` bersifat async;
  `cacheComponents` aktif (jangan pakai `export const dynamic`). Baca `node_modules/next/dist/docs/`
  sebelum menulis kode (lihat `AGENTS.md`).
- Font memakai paket `geist` (self-hosted), bukan Google Fonts, agar build tidak bergantung jaringan.
- Fungsi `SECURITY DEFINER` berada di schema `private` sehingga tidak terekspos lewat API.
- Tipe database: `src/lib/supabase/database.types.ts` (regenerasi setiap skema berubah).

## Roadmap

Roadmap resmi, status per fase, dan keputusan terbuka: [`docs/ROADMAP.md`](docs/ROADMAP.md). Peta dependensi modul dan audit tabel: [`docs/MODULE-DEPENDENCIES.md`](docs/MODULE-DEPENDENCIES.md). Audit Fase 6a: [`docs/AUDIT-FASE-6A.md`](docs/AUDIT-FASE-6A.md). Fase 6b: [`docs/PHASE-6B.md`](docs/PHASE-6B.md). Fase 6c: [`docs/PHASE-6C.md`](docs/PHASE-6C.md).

1 Audit ✅ · 2 Foundation ⏳ (R2/worker belum) · 3 Geografis ✅ · 4 Database sarana ✅ · 5 GAPEKA Manager ⏳ · **6 Railway Animation 🔶 aktif (6a ✅, 6b kode+tes sintetis ✅, data rel nyata belum)** · 7 Sensus · 8 Information Inbox · 9 Gallery & Community (diperluas) · 10 Bot WhatsApp · 11 Final Testing
Setelah Phase 11 (terkunci, hanya perencanaan): 12 KRL Network & Information · 13 KLB Center · 14 Railway Intelligence · 15 Expansion Integration & Testing.

## Prinsip data

Tidak ada koordinat, jadwal, atau geometri rel yang dikarang. Data yang belum tersedia ditandai
`incomplete`/`unresolved`. Animasi GAPEKA adalah **simulasi berbasis jadwal**, bukan posisi GPS aktual.


## Phase 3b — Impor stasiun

- Halaman `/admin/import/stations` (khusus Admin; login di `/login`). Unggah GeoJSON (mis. ekspor Overpass Turbo) atau CSV (kolom wajib `name`, `latitude`, `longitude`).
- Alur: **Pratinjau** (tanpa menulis) → **Impor**. Hanya baris `new` yang disisipkan; duplikat/konflik dilaporkan. Semua data impor berstatus `unverified` dengan sumber dan batch tercatat.
- Batas file 4 MB (limit body Vercel ~4,5 MB), maks 20.000 baris, 1000 baris per panggilan RPC.
- Tidak ada koordinat yang dikarang: tabel stasiun kosong sampai Admin mengunggah data.
- Tes: `npm test` (41 cek parser/validasi) dan skrip SQL di `supabase/tests/` (berjalan lalu rollback).
- Catatan: jika konfirmasi email Supabase Auth aktif, akun baru harus dikonfirmasi sebelum login.
- Belum teruji: alur login → API → DB lewat HTTP (sandbox pengembangan tidak bisa menjangkau supabase.co). Uji lokal setelah menjadikan akun Anda Admin (lihat bagian bootstrap admin).

### Format "TrackKA Master Stasiun" (JSON)

Importer mengenali berkas `{ nama_dataset, data: [{ id, nama_stasiun, kode_stasiun, provinsi, daop_divre, status_operasi, ... }] }`
dan memakai sumber data **TrackKA Master Stasiun** (lisensi perlu diverifikasi). Kebijakan:
- Koordinat dipakai hanya bila `status_koordinat = cocok_nama_tepat`; kandidat lain dicatat di referensi sumber, titik tidak dibuat.
- Stasiun tanpa koordinat diimpor dengan `geom` kosong (belum tampil di peta).
- Kode yang dipakai lebih dari satu stasiun dalam file dibuang untuk semuanya; kode tak valid diabaikan.
- Provinsi, daop/divre, status operasi disimpan; semua baris `unverified`.

## Phase 3c — Peta publik (`/map`)

- MapLibre + ubin raster OpenStreetMap (atribusi © OpenStreetMap contributors tampil di peta). Titik stasiun dari `GET /api/stations/geojson` (hanya yang berkoordinat), diklaster, popup memakai `textContent` (aman dari injeksi HTML).
- Worker MapLibre disalin ke `public/maplibre/` oleh `scripts/copy-maplibre-worker.mjs` (jalan otomatis di postinstall/predev/prebuild; folder di-gitignore).
- Penggunaan ubin publik tile.openstreetmap.org dibatasi kebijakan OSM; untuk trafik produksi pakai penyedia ubin sendiri/berbayar.
- Teruji: render klaster/titik di Chromium dengan data tiruan. Belum teruji: data nyata dari DB dan klik popup.

## Phase 3d — Editor stasiun admin (`/admin/stations`)

- Khusus Admin. Daftar stasiun (default: tanpa koordinat), cari nama, klik peta atau geser penanda untuk menaruh titik, simpan lewat `PATCH /api/stations/[id]` (validasi server: batas Indonesia, hanya Admin; perubahan tercatat otomatis di riwayat dan audit).
- Koordinat kandidat yang ditahan importer tampil sebagai penanda kuning; Admin harus menerapkannya sendiri setelah memeriksa. Opsi "terverifikasi" hanya bila dicentang.
- `GET /api/stations` mendukung `coords=none|has`.
- Teruji: UI di Chromium dengan API tiruan (klik peta, validasi, PATCH, kandidat). Belum teruji: terhadap DB nyata (perlu login admin).

## Phase 3e — Jalur dan konektivitas

- **Impor jalur** `/admin/import/tracks` (Admin): GeoJSON LineString/MultiLineString dari OSM (`railway=rail|narrow_gauge|light_rail|subway`; abandoned/disused ditolak). Tiap way diimpor apa adanya sebagai potongan `incomplete` + `unverified`; idempoten per OSM way ID; maks 4 MB per file (pecah per wilayah).
- **Peta**: potongan jalur tampil mulai zoom 6 (garis putus-putus), diambil per kotak pandang dan disederhanakan (`GET /api/tracks/geojson?bbox=…`, maks 3000 fitur).
- **Konektivitas**: `GET /api/connections[?station=STA-0001]` (publik), `POST /api/connections` dan `DELETE /api/connections/[id]` (Admin). Hubungan tak berarah; tanpa `trackId` berstatus `unresolved`. **Tidak diturunkan otomatis** dari geometri — Admin yang menetapkan (belum ada UI-nya).
- Tes: `npm test` (parser jalur 16 cek) + `supabase/tests/track_import.sql`. Belum teruji end-to-end terhadap DB lewat HTTP.

## Phase 4a — Database sarana

- Tabel: `locomotives` (LOC-0001), `rolling_stock_units` (RS-0001; kategori penumpang/makan/pembangkit/bagasi/barang/inspeksi/khusus), `liveries` (LIV-0001), `train_formations` (FRM-0001) + `train_formation_units` (urutan sarana).
- Aturan data: nomor unit unik meski beda penulisan (`CC 201 77` = `cc-201-77`); status operasional hanya boleh diisi bila ada `source_reference`; formasi **wajib** bersumber; semua `unverified` secara default. Perubahan tercatat di `geographic_change_history` + `audit_logs` (pemicu generik).
- API: `GET/POST /api/{locomotives,rolling-stock,liveries,formations}`, `GET/PATCH/DELETE .../[id]` (ID UUID atau ID publik), `GET/PUT /api/formations/[id]/units` (PUT atomik). Baca publik, tulis hanya Admin; relasi memakai ID publik.
- UI: `/database` (cari, filter, detail). Belum ada UI penulisan/impor untuk Admin, dan foto (menunggu modul galeri + R2).
- Tes: `supabase/tests/railway_database.sql` (9 skenario) dan `npm test` (15 cek skema API). Belum teruji lewat HTTP terhadap DB nyata.

## Menu peta (`/map`) dan rencana CCTV

- Panel menu bergaya referensi "Peta kereta se-Indonesia": tab **Kereta** / **Stasiun**, baris pintasan (Stasiun dekat, Lokomotif, Perlintasan, CCTV, Galeri). Di ponsel berupa lembar bawah, di desktop panel kiri.
- Tab Stasiun: pencarian nama/kode dan **Stasiun dekat** (lokasi dibaca di peramban hanya setelah diklik dan izin diberikan; tidak dikirim ke server).
- Tab Kereta: belum ada kereta sampai GAPEKA aktif (Phase 5–6). Kelak berupa **Schedule-Based Simulation**; tidak ada fitur "Live GPS" karena tidak ada sumber GPS (spesifikasi melarang menyebut posisi simulasi sebagai GPS).
- Perlintasan, CCTV, Galeri: pintasan nonaktif ("Segera").
- **CCTV Dishub — belum dibangun, menunggu keputusan sumber.** Rencana: tabel `cctv_cameras` (nama, titik koordinat, penyedia/Dishub mana, URL halaman resmi, URL aliran bila ada, bukti izin/lisensi, status), diisi Admin, ditautkan ke stasiun/perlintasan terdekat, tampil sebagai lapisan peta. Prasyarat: Dishub mana (kota/provinsi), apakah ada API/izin resmi atau hanya halaman web publik. Tanpa izin penyedia, aplikasi hanya menautkan ke halaman resminya (tidak menyematkan atau mengambil ulang aliran video, tidak scraping).

## Fase 5a — Inti GAPEKA (dataset berversi, aktivasi atomik)

GAPEKA adalah **data jadwal**, bukan sumber koordinat GPS. Animasi di masa depan disebut *Schedule-Based Simulation*.

**Alur (Admin):**
1. `POST /api/admin/gapeka/versions` dengan dokumen JSON `railhub-gapeka/1` (maks 4 MB) → membuat versi **draft**, manifest cakupan, mengimpor perjalanan, lalu memvalidasi. Perjalanan dengan stasiun tak dikenal **tidak diimpor** dan dicatat sebagai galat impor (versi tidak bisa aktif sebelum diperbaiki).
2. `GET /api/admin/gapeka/versions[/id]` — lihat versi, manifest, laporan validasi.
3. `POST …/[id]/validate` — validasi ulang.
4. `POST …/[id]/activate {note?}` — satu transaksi: versi lama diarsipkan, penunjuk aktif berpindah. Versi arsip dapat diaktifkan lagi (rollback). Versi dengan galat validasi ditolak.
5. `DELETE …/[id]` — hanya draft.

Mode `partial` menyalin perjalanan di luar cakupan dari versi aktif. Versi aktif/arsip tidak dapat diubah.

**Publik (hanya dataset aktif):** `GET /api/gapeka/active`, `GET /api/gapeka/trips?q=&station=STA-xxxx&limit=&offset=`, `GET /api/gapeka/trips/[id]`. Tab Kereta di `/map` memakainya.

**Format `railhub-gapeka/1`:** `version{name,gapekaLabel,mode,effectiveFrom,effectiveUntil,notes}`, `coverage[{type:region|category,value,required}]`, `trips[{trainNumber,trainName,serviceType,category,region,days:"daily"|[mon..sun],validFrom,validUntil,sourceRef,stops[{station:"STA-0001",arrive:"HH:MM[:SS][+1]",depart}]}]`. Stasiun harus sudah ada di database.

**Pengujian:** `supabase/tests/gapeka_core.sql` (lulus, di-rollback), `npm test` (+18 pemeriksaan interchange). **Belum diuji:** alur HTTP→login→Supabase dengan data nyata. Parser PDF (Fase 5b) menunggu contoh PDF GAPEKA asli.

### Fase 5b (lokal) — Konversi PDF "DAFTAR WAKTU" → dokumen GAPEKA

PDF GAPEKA yang diuji (JADWAL KERETA JAWA 2026, 1.616 halaman) berisi teks, jadi tidak perlu OCR. Konversi dilakukan di komputer Anda/sandbox, bukan di Vercel:

```bash
pdftotext -layout JADWAL.pdf jadwal.txt
npx tsx scripts/gapeka/pdf-to-interchange.ts jadwal.txt keluaran/
# hasil: keluaran/gapeka-part-01.json (≤3 MB/bagian), report.json, stations-in-source.csv
```
Unggah `gapeka-part-01.json` ke `POST /api/admin/gapeka/versions` sebagai Admin.

**Hasil pada PDF contoh:** 2.089 KA (nomor unik, tanpa duplikat), 48.685 baris perhentian, 0 baris gagal, nomor urut tiap tabel utuh 1..n, tanpa anomali waktu. Rekonsiliasi dengan DAFTAR ISI: 1.263 KA cocok, jam berangkat/tiba **semuanya** sama; 24 entri DAFTAR ISI adalah "dinas rangkaian" (R…) yang memang tidak punya tabel.

**Aturan yang dipakai:** `Ls` = kolom Datang diisi "Ls" (dugaan: lewat langsung; dikonfirmasi pengguna) → hanya waktu lewat; `Berh`/`Sb` dicatat tanpa ditafsirkan dan tanpa waktu; waktu yang mundur >12 jam dianggap lewat tengah malam (+1), mundur kecil ditandai anomali dan KA-nya tidak diekspor; nama stasiun yang terpecah dua baris digabung.

**Tidak ada di sumber:** hari operasi (diperlakukan "setiap hari", dinyatakan di catatan versi, belum diverifikasi) dan wilayah. 375 KA tidak punya kategori yang terbaca.

**Pencocokan stasiun:** lewat kode (`code:TES`) yang harus unik di database, lalu nama sumber diperiksa dengan nama/nama alternatif di database (`src/lib/gapeka/station-match.ts`). Kode yang tidak ada, ganda, atau namanya jelas beda (mis. `JIS`: Jakarta International Stadium ≠ Jetis) **tidak dicocokkan**; KA yang memakainya tidak diimpor dan dicatat sebagai galat impor (versi tidak bisa diaktifkan). Dengan file master TrackKA saja, 435 dari 466 kode cocok, sehingga hanya 625 dari 2.089 KA yang lolos (simulasi lokal, belum lewat database). Kode yang perlu dilengkapi/diperbaiki ada di `report`/respons API (`rejected.unresolvedStations`).

### Halaman admin GAPEKA (`/admin/gapeka`)

Admin dapat mengunggah dokumen `railhub-gapeka/1`, melihat ringkasan (diimpor / ditolak / stasiun belum cocok), daftar versi, detail galat validasi, validasi ulang, aktivasi, rollback dan hapus draft. Diuji di Chromium dengan API ditiru (unggah berkas 2,3 MB nyata, detail, aktivasi; tanpa galat halaman). **Belum diuji** terhadap database/login nyata.

## Fase 6a — Schedule-Based Simulation (simulasi berbasis jadwal)

Posisi kereta di peta **dihitung dari jadwal GAPEKA aktif**, bukan GPS. Waktu memakai WIB (Asia/Jakarta); dataset Jawa seluruhnya WIB.

- DB: `gapeka_running_trips(p_now_s, p_dow)` (migrasi `…070000`, tes `supabase/tests/gapeka_running.sql`: 6 skenario lulus, termasuk KA lewat tengah malam dan hari operasi). API publik `GET /api/gapeka/running?s=&d=`.
- `src/lib/sim/position.ts`: keadaan kereta (di stasiun / di antara dua stasiun + fraksi) dari waktu; perhentian tanpa waktu dilewati.
- `src/lib/sim/route.ts`: graf dari potongan jalur, stasiun ditempelkan ke ruas terdekat (≤400 m), lintasan terpendek dengan pemeriksaan kewajaran (≤2,5× jarak lurus). **Tidak ada garis lurus pengganti**: bila stasiun tanpa koordinat, jauh dari jalur, jalur tidak tersambung, atau lintasan terlalu memutar, kereta **tidak digambar** dan dihitung sebagai "belum dapat digambar".
- Peta: kereta tampil mulai zoom 8 (maks 250 penanda), jalur dimuat per kotak pandang. Tab Kereta menampilkan jumlah kereta berjalan / tampak / belum dapat digambar.
- Tes: `scripts/tests/sim.test.ts` (18) + uji Chromium dengan API tiruan (KA dengan rute digambar & bergerak; KA tanpa rute / tanpa koordinat tidak digambar; KA selesai tidak tampil).

**Batas yang diketahui / belum diuji:** belum dicoba dengan jalur OSM nyata (kualitas sambungan potongan jalur menentukan berapa KA yang bisa digambar); potongan jalur dibatasi 3.000 fitur per permintaan sehingga tampilan luas tidak lengkap; pencarian ruas bersifat linear (cukup untuk kotak pandang, belum dioptimalkan); hasil rute belum disimpan (tahap berikutnya: cache segmen terpetakan + peninjauan admin). Catatan lama: lapisan teks pada peta (`cluster-count`) memakai `text-field` tanpa sumber `glyphs` pada gaya peta; perlu diperiksa di peramban nyata dan kemungkinan memerlukan server font.
