-- Draf KLB dari pesan saluran informasi (WhatsApp/Telegram/dll). Hanya menambah tabel baru. Tidak ada DROP.
-- Draf TIDAK PERNAH terbit otomatis: staf (moderator/admin) meninjau lalu menandai published/rejected.
create table public.klb_drafts (
  id uuid primary key default gen_random_uuid(),
  source_channel text not null default 'manual' check (length(source_channel) between 1 and 40),
  raw_text text not null check (length(raw_text) between 10 and 20000),
  parsed jsonb not null,
  warnings jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft','needs_review','published','rejected')),
  run_date date,
  train_number text check (train_number is null or length(train_number) <= 20),
  submitted_by uuid not null default auth.uid() references auth.users(id),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_note text check (review_note is null or length(review_note) <= 500),
  created_at timestamptz not null default now()
);
create index klb_drafts_status_idx on public.klb_drafts (status, created_at desc);
create index klb_drafts_run_idx on public.klb_drafts (run_date, train_number) where status = 'published';
alter table public.klb_drafts enable row level security;
-- publik hanya melihat yang sudah terbit; pengirim melihat miliknya; staf melihat semua
create policy klb_select on public.klb_drafts for select to anon, authenticated
  using (status = 'published' or submitted_by = (select auth.uid()) or private.is_staff());
create policy klb_insert on public.klb_drafts for insert to authenticated
  with check (submitted_by = (select auth.uid()) and status in ('draft','needs_review') and private.is_contributor());
create policy klb_staff_update on public.klb_drafts for update to authenticated
  using (private.is_staff()) with check (private.is_staff());
create policy klb_admin_delete on public.klb_drafts for delete to authenticated using (private.is_admin());
grant select on public.klb_drafts to anon, authenticated;
grant insert, update, delete on public.klb_drafts to authenticated;
