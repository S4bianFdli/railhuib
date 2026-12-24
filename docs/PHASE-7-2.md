# Phase 7.2 — Pengajuan Sensus (teks)

Hanya perubahan kode; tidak ada perubahan database selain migrasi 7.1/7.1b yang sudah disetujui.

- `src/lib/sensus/schemas.ts` — zod per modul (10 modul), `unknownFields` ("belum diketahui"), konsistensi target untuk update/bukti.
- `src/lib/sensus/handlers.ts` + `/api/sensus/submissions[/id[/submit|/withdraw]]` — buat (header `Idempotency-Key`, replay → 200), daftar (publik = hanya `accepted`; `?mine=1` login), detail, ubah draft/needs_info, kirim, tarik. Otorisasi final tetap RLS + trigger database; peran dicek server-side (`requireRole("user")`).
- `/sensus/new` — formulir mobile-first; kunci idempotensi per percobaan (tidak ganda saat klik ganda/ulang jaringan).
- Uji: `scripts/tests/sensus-schemas.test.ts` (18 lulus), `npm run build` lolos, tsc & eslint bersih.

**Belum diuji:** alur HTTP end-to-end terhadap Supabase production (sandbox tak bisa menjangkau Supabase; perlu login nyata), tampilan di perangkat nyata. Belum ada: daftar `/sensus`, `/sensus/mine`, foto, AI, pencocokan duplikat, moderasi Admin (tahap 7.3–7.7).
