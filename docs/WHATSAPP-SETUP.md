# Menyambungkan WhatsApp ke RailHub (jalur resmi)

Tujuan: Anda kirim sensus lewat WhatsApp, lalu otomatis tampil di peta sebagai **penilaian komunitas** (bukan verifikasi resmi).

## Yang bisa dan tidak bisa (fakta dari dokumentasi Meta)
- **Bisa, dan sudah dibuat:** kirim atau teruskan pesan sensus ke **nomor bisnis RailHub** (WhatsApp Business Cloud API). Webhook `/api/wa/webhook` membacanya.
- **Tidak bisa secara resmi:** membaca grup WhatsApp biasa. Groups API Meta hanya untuk akun bisnis resmi (OBA), maksimal **8 peserta** per grup, hanya lewat tautan undangan, dan tidak untuk nomor aplikasi WhatsApp Business. Tidak ada jalur resmi untuk "memantau" grup komunitas berisi banyak orang.
- **Tidak akan dibuat:** skrip yang menyambungkan WhatsApp pribadi Anda (mis. lewat WhatsApp Web atau pustaka tak resmi). Itu melanggar ketentuan WhatsApp, berisiko membuat nomor Anda diblokir, dan bertentangan dengan aturan proyek (hanya API resmi).

## Cara kerja yang disarankan
Di grup, **teruskan (forward)** pesan sensus ke kontak "RailHub" (nomor bisnis). Pesan dari nomor Anda yang terdaftar tepercaya langsung tampil di peta; dari nomor lain masuk antrean tinjauan admin (`/admin/whatsapp`).

## Langkah pemasangan (dilakukan pemilik, bukan saya)
1. Buat aplikasi di Meta for Developers, tambahkan produk WhatsApp, dan daftarkan nomor bisnis.
2. Di Vercel (Settings → Environment Variables, Production), isi variabel ini. **Jangan kirim nilainya ke chat atau commit ke repo:**
   - `WA_APP_SECRET` (App Secret aplikasi Meta, min. 16 karakter)
   - `WA_VERIFY_TOKEN` (kata sandi acak buatan Anda, min. 16 karakter)
   - `WA_ACCESS_TOKEN` dan `WA_PHONE_NUMBER_ID` (untuk balasan bot)
   - `SUPABASE_SERVICE_ROLE_KEY` (sudah ada bila fitur inbox berjalan)
   - Pengirim tepercaya (opsional, untuk tampil otomatis): `WA_TRUSTED_SENDERS` = nomor Anda dengan kode negara, dipisah koma (mis. `6281234567890`), dan `WA_TRUSTED_USER_ID` = ID akun RailHub Anda (UUID).
3. Redeploy production.
4. Di Meta → WhatsApp → Configuration: Callback URL `https://railhuib.vercel.app/api/wa/webhook`, Verify token = `WA_VERIFY_TOKEN`, lalu subscribe ke field `messages`.
5. Uji tanda tangan dari komputer Anda:
   `WA_APP_SECRET=... node scripts/wa/send-test.mjs https://railhuib.vercel.app/api/wa/webhook 6281234567890 "SENSUS 181 CC 206 13 63 YK"`
   Hasil `200 OK` berarti webhook menerima dan tanda tangan valid.

## Format pesan yang dikenali
Baris berisi **nomor KA + nomor lokomotif**, contoh: `KA 7 Argo Bromo Anggrek CC 206 13 29 SLO`, atau `SENSUS 181 CC 206 13 63 YK`. Tanggal `dd/mm/yyyy` sebelum baris dipakai sebagai tanggal pengamatan; bila tidak ada, dipakai hari ini (WIB). Baris `Pcc : ...` menjadi posisi terakhir.

## Keamanan
- Setiap permintaan wajib bertanda tangan Meta (HMAC-SHA256); yang tidak valid ditolak.
- Nomor pengirim disimpan hanya sebagai hash. Daftar tepercaya hanya ada di environment, bukan di database atau kode.
- Hasil selalu berlabel "penilaian komunitas", bukan informasi resmi operator. Sensus sementara dan dibersihkan otomatis setelah kereta selesai jalan.

## Belum teruji
Semua ini **belum pernah diuji terhadap Meta sungguhan**: hanya diuji dengan payload simulasi (tanda tangan, parser, dan daftar tepercaya).
