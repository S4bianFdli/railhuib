# Phase 6 Final — Step 1: Audit master stasiun v4.8 (pra-import)

Sumber: `railhub_master_stasiun_indonesia_plus_penelusuran_batch1-25_audit_nonaktif11` (versi `4.8-audit-koordinat-nonaktif-tahap11`).
Audit read-only dengan `scripts/audit-stations.mts` memakai parser aplikasi yang sama dengan import Admin. **Production belum disentuh** (tabel stasiun = 0 baris).

| Pemeriksaan | Hasil |
|---|---|
| Entri | 1.070 (deklarasi 1.070; catatan file menyebut "1.071" — selisih 1, tidak dapat ditelusuri dari file) |
| ID (`STN-xxxx`) duplikat | 0 |
| Nama+provinsi duplikat | 0 |
| Lolos parser / ditolak | 1.070 / 0 |
| Kode valid | 5 kode tidak valid (dikosongkan, bukan dikarang); 30 tanpa kode ("-") |
| Kode ganda antar stasiun | 20 kode dipakai >1 stasiun (mis. SMO, BJK, CPT, GN, GG, KLS, KRP, KEU, MBM, MDI, MA, PAG, PTR, PGR, RPH, RBG, SKA, SGT, TGD, "?"). Importer menjatuhkan **46** kode ganda (kode dikosongkan, stasiun tetap diimpor) — butuh keputusan/penyelesaian manual dari sumber resmi |
| Koordinat di file | 955 terisi, 115 kosong; 0 di luar Indonesia, 0 bernilai 0 |
| Koordinat yang akan DIPAKAI | hanya status terpercaya (aturan `TRUSTED_COORD_STATUSES`): **784 stasiun berkoordinat**; **175 koordinat ditahan** (status "kandidat/perlu verifikasi/konflik") dan **286 stasiun tanpa koordinat** → tidak ada titik tebakan |
| Koordinat identik | 1 pasangan mencurigakan: STN-0344 Jetis (Ponorogo) dan STN-0388 Kanigoro memakai `-7.81611,112.01889` → salah satu salah; perlu pemeriksaan |
| Status operasi | Beroperasi 602 · Tidak beroperasi 437 · Reaktivasi 11 · Beroperasi terbatas 6 · Konstruksi 4 · Museum 3 · Direncanakan 3 · Belum beroperasi 3 · Akan ditutup 1 |
| Provinsi | Jatim 297, Jateng 236, Jabar 182, Sumut 79, DKI 57, Sumsel 57, Sumbar 42, Banten 41, Lampung 29, DIY 23, Sulsel 14, Aceh 12, Bengkulu 1 |

## Temuan yang perlu keputusan
1. 20 kelompok kode ganda — kode dikosongkan pada duplikat; tidak ada kode yang saya pilih sendiri.
2. Koordinat identik Jetis (Ponorogo)/Kanigoro — saya sarankan koordinat **keduanya ditahan** sampai diperiksa (belum ditahan di parser; perlu keputusan).
3. 175 koordinat berstatus kandidat tidak diimpor; stasiun tetap masuk tanpa koordinat.
4. Dataset berasal dari Wikipedia dan butuh verifikasi terhadap data resmi (catatan file).

## Rencana import (menunggu persetujuan)
Import lewat Admin web (`/api/admin/imports/stations`, idempotent, fungsi `import_stations`, ada audit log), file 1,4 MB < batas 4 MB. Tidak menimpa data (tabel kosong). Sandbox ini tidak dapat menjangkau `*.supabase.co`, sehingga import dari sini hanya dapat lewat MCP SQL dalam batch — atau Anda unggah file di Admin web. Setelah itu saya verifikasi jumlah lewat SQL.
