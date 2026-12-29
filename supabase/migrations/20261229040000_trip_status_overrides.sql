-- Status operasional harian per KA: terlambat / lebih awal / dibatalkan (pelaporan Admin, tampil ke publik).
-- Tidak mengubah GAPEKA; hanya penyesuaian per tanggal layanan (WIB). Data dibersihkan otomatis setelah 3 hari.
create table if not exists public.trip_status_overrides (
  id uuid primary key default gen_random_uuid(),
  train_number text not null check (length(train_number) between 1 and 12),
  service_date date not null,
  kind text not null check (kind in ('delayed','early','cancelled')),
  minutes integer not null default 0 check (minutes between 0 and 720),
  note text check (note is null or length(note) <= 300),
  reported_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (train_number, service_date),
  check ((kind = 'cancelled' and minutes = 0) or (kind <> 'cancelled' and minutes > 0))
);
alter table public.trip_status_overrides enable row level security;
revoke all on public.trip_status_overrides from public, anon, authenticated;
grant select on public.trip_status_overrides to anon, authenticated;
grant insert, update, delete on public.trip_status_overrides to authenticated;
create policy trip_status_select_anon on public.trip_status_overrides for select to anon using (true);
create policy trip_status_select_auth on public.trip_status_overrides for select to authenticated using (true);
create policy trip_status_ins on public.trip_status_overrides for insert to authenticated with check ((select private.is_admin()));
create policy trip_status_upd on public.trip_status_overrides for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy trip_status_del on public.trip_status_overrides for delete to authenticated using ((select private.is_admin()));

create or replace function public.trip_status_today()
returns table (train_number text, service_date date, kind text, minutes integer, note text)
language sql stable security invoker set search_path = '' as $$
  select o.train_number, o.service_date, o.kind, o.minutes, o.note
  from public.trip_status_overrides o
  where o.service_date >= ((now() at time zone 'Asia/Jakarta')::date - 1)
  order by o.service_date desc, o.train_number;
$$;
grant execute on function public.trip_status_today() to anon, authenticated;

create or replace function public.automation_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a integer; b integer; c integer;
begin
  delete from public.system_health_checks where checked_at < now() - interval '14 days'; get diagnostics a = row_count;
  delete from cron.job_run_details where end_time < now() - interval '7 days'; get diagnostics b = row_count;
  delete from public.trip_status_overrides where service_date < ((now() at time zone 'Asia/Jakarta')::date - 3); get diagnostics c = row_count;
  return jsonb_build_object('health_checks_deleted', a, 'cron_log_deleted', b, 'trip_status_deleted', c);
end $$;
revoke all on function public.automation_cleanup() from public, anon, authenticated;
