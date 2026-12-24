-- Phase 7.7: catatan proses ekstraksi AI (NVIDIA NIM). AI hanya asisten: tabel ini TIDAK menulis ke tabel entitas.
-- Aditif. Kuota per akun dijaga trigger (bukan hanya kode aplikasi).
create table public.sensus_ai_runs (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  module public.sensus_module not null,
  provider text not null check (char_length(provider) <= 40),
  model text not null check (char_length(model) <= 120),
  prompt_version text not null check (char_length(prompt_version) <= 40),
  input_hash text not null check (input_hash ~ '^[0-9a-f]{64}$'),
  output jsonb check (output is null or octet_length(output::text) <= 20000),
  status text not null check (status in ('ok', 'invalid', 'error')),
  latency_ms integer check (latency_ms >= 0),
  created_at timestamptz not null default now()
);
create index sensus_ai_runs_user_idx on public.sensus_ai_runs (requested_by, created_at desc);

create function private.sensus_ai_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.requested_by is distinct from (select auth.uid()) then
    raise exception 'Hanya atas nama akun sendiri' using errcode = '42501';
  end if;
  if not (select private.is_admin()) and
     (select count(*) from public.sensus_ai_runs r where r.requested_by = new.requested_by and r.created_at > now() - interval '24 hours') >= 20 then
    raise exception 'Batas 20 pemakaian AI per 24 jam tercapai' using errcode = '54000';
  end if;
  return new;
end;
$$;
revoke all on function private.sensus_ai_guard() from public, anon, authenticated;
create trigger sensus_ai_guard_t before insert on public.sensus_ai_runs
  for each row execute function private.sensus_ai_guard();

alter table public.sensus_ai_runs enable row level security;
revoke all on public.sensus_ai_runs from anon, authenticated;
grant select, insert on public.sensus_ai_runs to authenticated;
create policy sensus_ai_select on public.sensus_ai_runs for select to authenticated
  using (requested_by = (select auth.uid()) or (select private.is_admin()));
create policy sensus_ai_insert on public.sensus_ai_runs for insert to authenticated
  with check (requested_by = (select auth.uid()));
