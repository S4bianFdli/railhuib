-- Kotak masuk WhatsApp (WhatsApp Business Cloud API, resmi): pesan teks yang masuk ke nomor bisnis RailHub disimpan di sini.
-- Pengirim disimpan hanya sebagai hash HMAC (nomor telepon tidak disimpan). Hanya Admin yang dapat membaca/menangani; penulisan oleh webhook (service_role).
create table if not exists public.wa_inbox (
  id uuid primary key default gen_random_uuid(),
  wa_message_id text not null unique,
  sender_hash text not null,
  body text not null check (length(body) between 1 and 4000),
  received_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new','done','ignored')),
  handled_by uuid references auth.users(id) on delete set null,
  handled_at timestamptz
);
create index if not exists wa_inbox_status_idx on public.wa_inbox (status, received_at desc);
alter table public.wa_inbox enable row level security;
revoke all on public.wa_inbox from public, anon, authenticated;
grant select on public.wa_inbox to authenticated;
grant update (status, handled_by, handled_at) on public.wa_inbox to authenticated;
create policy wa_inbox_select_admin on public.wa_inbox for select to authenticated using ((select private.is_admin()));
create policy wa_inbox_update_admin on public.wa_inbox for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- pembersihan otomatis: pesan yang sudah ditangani/diabaikan dihapus setelah 30 hari
create or replace function public.automation_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a integer; b integer; c integer; d integer;
begin
  delete from public.system_health_checks where checked_at < now() - interval '14 days'; get diagnostics a = row_count;
  delete from cron.job_run_details where end_time < now() - interval '7 days'; get diagnostics b = row_count;
  delete from public.trip_status_overrides where service_date < ((now() at time zone 'Asia/Jakarta')::date - 3); get diagnostics c = row_count;
  delete from public.wa_inbox where status <> 'new' and received_at < now() - interval '30 days'; get diagnostics d = row_count;
  return jsonb_build_object('health_checks_deleted', a, 'cron_log_deleted', b, 'trip_status_deleted', c, 'wa_inbox_deleted', d);
end $$;
revoke all on function public.automation_cleanup() from public, anon, authenticated;
