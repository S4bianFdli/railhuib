-- Phase 7.5: ringkasan penilaian komunitas + penerapan label 'community_assessed' oleh Admin (aditif).
-- Label ini BUKAN verifikasi resmi dan tidak pernah menjadi 'verified'.
-- Ringkasan hanya angka (tanpa identitas penilai). Syarat: >=3 penilaian "correct" dari akun lain
-- berumur >=3 hari (bukan pemilik pengajuan) dan 0 "incorrect".
create function public.sensus_assessment_summary(p_submission uuid)
returns table (correct int, incorrect int, additional int, eligible_correct int, meets_threshold boolean)
language sql stable security definer set search_path = '' as $$
  with s as (select id, submitted_by from public.sensus_submissions where id = p_submission and status = 'accepted'),
  a as (
    select x.verdict, (u.created_at <= now() - interval '3 days' and x.user_id is distinct from s.submitted_by) as eligible
    from public.sensus_assessments x join s on s.id = x.submission_id left join public.profiles u on u.id = x.user_id
  )
  select count(*) filter (where verdict = 'correct')::int,
         count(*) filter (where verdict = 'incorrect')::int,
         count(*) filter (where verdict = 'additional')::int,
         count(*) filter (where verdict = 'correct' and eligible)::int,
         (count(*) filter (where verdict = 'correct' and eligible) >= 3 and count(*) filter (where verdict = 'incorrect') = 0)
  from a;
$$;
revoke all on function public.sensus_assessment_summary(uuid) from public;
grant execute on function public.sensus_assessment_summary(uuid) to anon, authenticated;

create function public.sensus_set_community_status(p_submission uuid, p_apply boolean default true)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  s public.sensus_submissions%rowtype;
  sm record;
  cur text;
  want public.verification_status;
  n int;
begin
  if not (select private.is_admin()) then raise exception 'Hanya Admin' using errcode = '42501'; end if;
  select * into s from public.sensus_submissions where id = p_submission;
  if not found or s.status <> 'accepted' or s.resulting_entity_id is null then
    raise exception 'Pengajuan harus berstatus accepted dengan entitas hasil' using errcode = '22023';
  end if;
  select * into sm from public.sensus_assessment_summary(p_submission);
  if p_apply and not sm.meets_threshold then
    raise exception 'Ambang penilaian komunitas belum terpenuhi (>=3 "correct" layak, 0 "incorrect")' using errcode = '22023';
  end if;
  want := case when p_apply then 'community_assessed' else 'unverified' end;
  if s.resulting_entity_type = 'locomotive' then
    select verification_status::text into cur from public.locomotives where id = s.resulting_entity_id;
  elsif s.resulting_entity_type = 'rolling_stock' then
    select verification_status::text into cur from public.rolling_stock_units where id = s.resulting_entity_id;
  elsif s.resulting_entity_type = 'livery' then
    select verification_status::text into cur from public.liveries where id = s.resulting_entity_id;
  else
    select verification_status::text into cur from public.train_formations where id = s.resulting_entity_id;
  end if;
  if cur is null then raise exception 'Entitas tidak ditemukan' using errcode = 'P0002'; end if;
  -- hanya mengubah antara unverified <-> community_assessed; 'verified'/'unresolved' tidak disentuh
  if cur not in ('unverified', 'community_assessed') then
    return jsonb_build_object('changed', false, 'status', cur, 'reason', 'status entitas ditetapkan Admin; tidak diubah');
  end if;
  if cur = want::text then return jsonb_build_object('changed', false, 'status', cur); end if;
  if s.resulting_entity_type = 'locomotive' then update public.locomotives set verification_status = want where id = s.resulting_entity_id;
  elsif s.resulting_entity_type = 'rolling_stock' then update public.rolling_stock_units set verification_status = want where id = s.resulting_entity_id;
  elsif s.resulting_entity_type = 'livery' then update public.liveries set verification_status = want where id = s.resulting_entity_id;
  else update public.train_formations set verification_status = want where id = s.resulting_entity_id; end if;
  get diagnostics n = row_count;
  return jsonb_build_object('changed', n = 1, 'status', want::text);
end;
$$;
revoke all on function public.sensus_set_community_status(uuid, boolean) from public, anon;
grant execute on function public.sensus_set_community_status(uuid, boolean) to authenticated;
