-- Perbaikan "server sibuk" saat memuat GAPEKA parsial: salinan 2.089 perjalanan memakan ~23 dtk (> batas 8 dtk peran authenticated).
-- Penyebab: trigger penjaga memeriksa status versi per baris di bawah RLS (is_admin() dievaluasi puluhan ribu kali).
-- Perbaikan: (1) penjaga menjadi SECURITY DEFINER (hanya membaca/menurunkan status versi; tetap hanya terpicu oleh penulisan yang sudah lolos RLS),
-- (2) salinan parsial memakai INSERT berbasis himpunan. Uji ukur (di-rollback): salinan 18 dtk -> 2,6 dtk.
alter function private.guard_gapeka_stops() security definer;
alter function private.guard_gapeka_trips() security definer;

create or replace function public.create_gapeka_version(p_meta jsonb, p_coverage jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v public.gapeka_dataset_versions;
  base uuid;
  copied int := 0;
begin
  if jsonb_typeof(p_coverage) is distinct from 'array' or jsonb_array_length(p_coverage) = 0 then
    raise exception 'Coverage Manifest wajib diisi';
  end if;
  if (p_meta ->> 'update_mode') = 'partial' then
    select version_id into base from public.gapeka_active_dataset;
    if base is null then raise exception 'Pembaruan parsial membutuhkan dataset aktif sebagai dasar'; end if;
  end if;

  insert into public.gapeka_dataset_versions (name, gapeka_label, update_mode, base_version_id, effective_from, effective_until, notes)
  values (p_meta ->> 'name', p_meta ->> 'gapeka_label', coalesce(p_meta ->> 'update_mode', 'full'), base,
          (p_meta ->> 'effective_from')::date, nullif(p_meta ->> 'effective_until', '')::date, p_meta ->> 'notes')
  returning * into v;

  insert into public.gapeka_coverage_manifest (version_id, scope_type, scope_value, required)
  select v.id, x ->> 'type', x ->> 'value', coalesce((x ->> 'required')::boolean, true)
  from jsonb_array_elements(p_coverage) as t(x);

  if base is not null then
    create temp table _gapeka_copy on commit drop as
      select t.id as old_id, gen_random_uuid() as new_id, t.train_number, t.train_name, t.service_type, t.category, t.region,
             t.operating_days, t.valid_from, t.valid_until, t.source_ref
      from public.gapeka_trips t
      where t.version_id = base and not private.trip_in_scope(v.id, t.region, t.category);
    insert into public.gapeka_trips (id, version_id, train_number, train_name, service_type, category, region, operating_days, valid_from, valid_until, source_ref)
      select new_id, v.id, train_number, train_name, service_type, category, region, operating_days, valid_from, valid_until, source_ref from _gapeka_copy;
    get diagnostics copied = row_count;
    insert into public.gapeka_trip_stops (trip_id, seq, station_id, arrival_s, departure_s)
      select m.new_id, s.seq, s.station_id, s.arrival_s, s.departure_s
      from _gapeka_copy m join public.gapeka_trip_stops s on s.trip_id = m.old_id;
    drop table _gapeka_copy;
  end if;
  return jsonb_build_object('id', v.id, 'public_id', v.public_id, 'copied_trips', copied);
end;
$$;
