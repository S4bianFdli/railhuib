# Phase 8.1–8.2 — Inti Inbox, API kiriman, UI pengguna

Status: **dikerjakan lokal; BELUM diterapkan ke production** (menunggu persetujuan pengguna).

## Isi
- Migrasi `20261225000000_inbox_core.sql`: enum status/kanal/kategori, `inbox_items`, `inbox_attachments`, `inbox_events` (append-only), state machine status, kuota (user 20 / contributor 60 / admin 1000 per 24 jam), RLS privat (pemilik + admin), bucket privat `inbox-files` (10 MB).
- API: `/api/inbox/items` (GET/POST, Idempotency-Key), `/items/[id]` (GET/PATCH), `/resubmit`, `/attachments` (POST/DELETE).
- UI: `/inbox`, `/inbox/new`, `/inbox/[id]`; unggah klien memperkecil gambar & membuang EXIF, memverifikasi magic bytes, SHA-256.

## Terverifikasi (nyata)
- `scripts/db-tests/inbox-core.mjs`: 50/50 lulus di replika lokal (PGlite).
- `scripts/tests/inbox-schemas.test.ts`: 15/15 lulus. `npm test`, `npm run test:db`, tsc, build: lulus. ESLint: 0 error (1 peringatan `<img>` untuk gambar signed URL, disengaja).

## Belum teruji
- Kebijakan Storage (bucket/policy) — replika lokal tidak punya skema `storage`.
- Alur HTTP end-to-end dengan login nyata, unggahan nyata, signed URL.
- Perilaku di perangkat Android nyata.
- Tidak ada job latar/AI/OCR (tahap 8.3), tidak ada pusat verifikasi admin (8.4).
