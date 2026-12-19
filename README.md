# RailHub — Connecting Railway Information

Platform informasi perkeretaapian Indonesia dan komunitas Railfans.
Next.js 16 · React 19 · TypeScript · Supabase (PostgreSQL, Auth, RLS, PostGIS).

> **Status: Phase 2 (Foundation) selesai.** Fitur lain (peta, GAPEKA, sensus, bot WhatsApp)
> belum dibuat. Lihat roadmap di bawah. Jangan menganggap fitur aktif sebelum terverifikasi.

## Yang sudah ada

| Area | Isi | Status uji |
| --- | --- | --- |
| Database | `profiles`, `user_roles`, `audit_logs`, enum `app_role`, PostGIS 3.3.7 | Diuji (17 skenario SQL) |
| Role | Hanya `user`, `contributor`, `admin`. Akun baru otomatis `user`. Hanya admin yang boleh mengubah role | Diuji di level database |
| Keamanan DB | RLS + grant kolom + trigger guard (admin terakhir) + audit otomatis perubahan role | Diuji; advisor keamanan Supabase bersih |
| Backend | `proxy.ts` (refresh sesi), `lib/auth/rbac.ts` (`requireRole`), `GET /api/health`, `GET /api/me`, `PATCH /api/admin/users/[id]/role` | Build, type-check, lint lulus. Respons 401 tanpa login terverifikasi. Jalur login→database **belum diuji end-to-end** |
| UI | Halaman beranda berisi status pengembangan | Build lulus |

Yang **belum** ada: halaman login/daftar, Cloudflare R2, worker/antrean, semua modul
Phase 3 ke atas, notifikasi, deployment ke Vercel.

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

1. ✅ Phase 1 — Audit (repo kosong, greenfield)
2. ✅ Phase 2 — Foundation (auth, role, RLS, audit, PostGIS)
3. ⏳ Phase 3 — Geographic Foundation (stasiun, jalur rel, OSM, editor peta)
4. Phase 4 — Database sarana · 5 — GAPEKA Manager · 6 — Animasi berbasis jadwal
5. Phase 7 — Sensus · 8 — Information Inbox · 9 — Galeri & Komunitas · 10 — Bot WhatsApp · 11 — Pengujian akhir

## Prinsip data

Tidak ada koordinat, jadwal, atau geometri rel yang dikarang. Data yang belum tersedia ditandai
`incomplete`/`unresolved`. Animasi GAPEKA adalah **simulasi berbasis jadwal**, bukan posisi GPS aktual.
