-- Otomasi 24 jam: pemeriksaan kesehatan terjadwal + pembersihan log. Tidak menghapus data pengguna/sumber/audit.
create table if not exists public.system_health_checks (
  id bigserial primary key,
  checked_at timestamptz not null default now(),
  http_request_id bigint,
  http_status integer,
  http_ok boolean,
  active_gapeka boolean not null,
  running_trips integer,
  cron_failed_1d integer not null default 0,
  cron_stale boolean not null default false,
  ok boolean not null default true,
  details jsonb not null default '{}'::jsonb
);
create index if not exists system_health_checks_at_idx on public.system_health_checks (checked_at desc);
alter table public.system_health_checks enable row level security;
revoke all on public.system_health_checks from public, anon, authenticated;
grant select on public.system_health_checks to authenticated;
create policy system_health_admin_select on public.system_health_checks for select to authenticated using (private.is_admin());

create or replace function public.automation_health_check()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_prev record; v_req bigint; v_active boolean; v_run integer := null; v_failed integer; v_stale boolean; v_id bigint;
  v_now_s integer := extract(epoch from (now() at time zone 'Asia/Jakarta')::time)::integer;
  v_dow integer := extract(isodow from (now() at time zone 'Asia/Jakarta'))::integer - 1;
begin
  -- isi hasil HTTP dari pemeriksaan sebelumnya (pg_net asinkron)
  for v_prev in select id, http_request_id from public.system_health_checks where http_request_id is not null and http_status is null and checked_at < now() - interval '1 minute' loop
    update public.system_health_checks c set http_status = r.status_code, http_ok = (r.status_code = 200),
           ok = c.ok and (r.status_code = 200)
      from net._http_response r where r.id = v_prev.http_request_id and c.id = v_prev.id;
  end loop;
  select net.http_get(url := 'https://railhuib.vercel.app/api/health', timeout_milliseconds := 15000) into v_req;
  select exists (select 1 from public.gapeka_active_dataset) into v_active;
  if v_active then
    select jsonb_array_length(public.gapeka_running_trips(v_now_s, v_dow)->'trips') into v_run;
    if v_run is null then v_run := null; end if;
  end if;
  select count(*) into v_failed from cron.job_run_details where status = 'failed' and start_time > now() - interval '1 day';
  select not exists (select 1 from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'inbox-jobs-run') and start_time > now() - interval '10 minutes') into v_stale;
  insert into public.system_health_checks (http_request_id, active_gapeka, running_trips, cron_failed_1d, cron_stale, ok)
  values (v_req, v_active, v_run, v_failed, v_stale, v_active and v_failed = 0 and not v_stale) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.automation_health_check() from public, anon, authenticated;

create or replace function public.automation_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a integer; b integer;
begin
  delete from public.system_health_checks where checked_at < now() - interval '14 days'; get diagnostics a = row_count;
  delete from cron.job_run_details where end_time < now() - interval '7 days'; get diagnostics b = row_count;
  return jsonb_build_object('health_checks_deleted', a, 'cron_log_deleted', b);
end $$;
revoke all on function public.automation_cleanup() from public, anon, authenticated;

-- Status untuk panel admin (hanya Admin)
create or replace function public.automation_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when not private.is_admin() then null else jsonb_build_object(
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('name', j.jobname, 'schedule', j.schedule, 'active', j.active,
        'last_run', (select max(start_time) from cron.job_run_details d where d.jobid = j.jobid),
        'last_status', (select status from cron.job_run_details d where d.jobid = j.jobid order by start_time desc limit 1),
        'failed_1d', (select count(*) from cron.job_run_details d where d.jobid = j.jobid and d.status = 'failed' and d.start_time > now() - interval '1 day')
      ) order by j.jobid), '[]'::jsonb) from cron.job j),
    'checks', (select coalesce(jsonb_agg(to_jsonb(c) order by c.checked_at desc), '[]'::jsonb) from (select * from public.system_health_checks order by checked_at desc limit 30) c)
  ) end;
$$;
revoke all on function public.automation_status() from public, anon;
grant execute on function public.automation_status() to authenticated;

select cron.schedule('health-check', '*/10 * * * *', 'select public.automation_health_check()');
select cron.schedule('maintenance-cleanup', '17 3 * * *', 'select public.automation_cleanup()');
