-- Phase 7.4: penerimaan/penggabungan pengajuan Sensus oleh Admin (transaksional, idempoten, aditif).
-- SECURITY INVOKER + cek admin: RLS tabel entitas tetap berlaku. Entitas baru selalu 'unverified'
-- (tidak pernah verified otomatis). Pengajuan 'accepted' != entitas 'verified'.
create function public.sensus_accept(p_submission uuid, p_mode text default 'accept', p_target uuid default null, p_message text default null)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  s public.sensus_submissions%rowtype;
  p jsonb;
  et text;
  new_id uuid;
  v_liv uuid;
  v_loco uuid;
  v_cat text;
  v_warn text[] := '{}';
  v_cars uuid[] := '{}';
  v_car text;
  v_cid uuid;
  v_missing int := 0;
  n int;
begin
  if not (select private.is_admin()) then
    raise exception 'Hanya Admin' using errcode = '42501';
  end if;
  if p_mode not in ('accept', 'merge') then
    raise exception 'Mode tidak dikenal: %', p_mode using errcode = '22023';
  end if;
  select * into s from public.sensus_submissions where id = p_submission for update;
  if not found then raise exception 'Pengajuan tidak ditemukan' using errcode = 'P0002'; end if;
  if s.status in ('accepted', 'merged') then   -- idempoten: ulangi = tidak melakukan apa-apa
    return jsonb_build_object('status', s.status, 'entity_type', s.resulting_entity_type, 'entity_id', s.resulting_entity_id, 'replayed', true);
  end if;
  if s.status <> 'submitted' then
    raise exception 'Hanya pengajuan berstatus submitted yang dapat diproses (sekarang: %)', s.status using errcode = '22023';
  end if;
  p := s.payload;
  et := case when s.module = 'locomotive' then 'locomotive' when s.module = 'livery' then 'livery'
             when s.module = 'formation' then 'formation' when s.module = 'trainset' then null else 'rolling_stock' end;
  if et is null then
    raise exception 'Modul trainset belum memiliki tabel entitas; belum dapat diterima' using errcode = '22023';
  end if;

  if p_mode = 'merge' then
    if p_target is null then raise exception 'Penggabungan wajib menyebut entitas target' using errcode = '22023'; end if;
    if not exists (select 1 from public.locomotives where et = 'locomotive' and id = p_target and archived_at is null
                   union all select 1 from public.rolling_stock_units where et = 'rolling_stock' and id = p_target and archived_at is null
                   union all select 1 from public.liveries where et = 'livery' and id = p_target and archived_at is null
                   union all select 1 from public.train_formations where et = 'formation' and id = p_target and archived_at is null) then
      raise exception 'Entitas target tidak ditemukan / terarsip / beda jenis' using errcode = 'P0002';
    end if;
    update public.sensus_submissions set status = 'merged', resulting_entity_type = et, resulting_entity_id = p_target,
           review_message = coalesce(nullif(btrim(p_message), ''), 'Digabung ke entitas yang sudah ada')
     where id = s.id;
    return jsonb_build_object('status', 'merged', 'entity_type', et, 'entity_id', p_target, 'replayed', false);
  end if;

  if s.action = 'add_evidence' then
    update public.sensus_submissions set status = 'accepted', review_message = nullif(btrim(p_message), '') where id = s.id;
    return jsonb_build_object('status', 'accepted', 'entity_type', s.target_entity_type, 'entity_id', s.target_entity_id, 'replayed', false);
  end if;

  if p ? 'livery' then select id into v_liv from public.liveries where lower(btrim(name)) = lower(btrim(p ->> 'livery'));
    if v_liv is null then v_warn := array_append(v_warn, ('livery "' || (p ->> 'livery') || '" belum ada di database; tidak ditautkan')); end if; end if;

  if s.action = 'update_entity' then
    if p ? 'number' or p ? 'name' then
      raise exception 'Perubahan nomor/nama belum didukung lewat pembaruan (gunakan alias/penggabungan)' using errcode = '22023';
    end if;
    new_id := s.target_entity_id;
    et := s.target_entity_type;
    if et = 'locomotive' then
      update public.locomotives set
        class = case when p ? 'class' then p ->> 'class' else class end,
        loco_type = case when p ? 'locoType' then p ->> 'locoType' else loco_type end,
        manufacturer = case when p ? 'manufacturer' then p ->> 'manufacturer' else manufacturer end,
        build_year = case when p ? 'buildYear' then (p ->> 'buildYear')::smallint else build_year end,
        depot = case when p ? 'depot' then p ->> 'depot' else depot end,
        operator = case when p ? 'operator' then p ->> 'operator' else operator end,
        operational_status = case when p ? 'operationalStatus' then p ->> 'operationalStatus' else operational_status end,
        livery_id = coalesce(v_liv, livery_id),
        notes = case when p ? 'notes' then p ->> 'notes' else notes end,
        source_reference = s.source_reference
      where id = new_id;
    elsif et = 'rolling_stock' then
      update public.rolling_stock_units set
        class = case when p ? 'class' then p ->> 'class' else class end,
        manufacturer = case when p ? 'manufacturer' then p ->> 'manufacturer' else manufacturer end,
        build_year = case when p ? 'buildYear' then (p ->> 'buildYear')::smallint else build_year end,
        operator = case when p ? 'operator' then p ->> 'operator' else operator end,
        operational_status = case when p ? 'operationalStatus' then p ->> 'operationalStatus' else operational_status end,
        livery_id = coalesce(v_liv, livery_id),
        notes = case when p ? 'notes' then p ->> 'notes' else notes end,
        source_reference = s.source_reference
      where id = new_id;
    elsif et = 'livery' then
      update public.liveries set
        description = case when p ? 'description' then p ->> 'description' else description end,
        period_start = case when p ? 'periodStart' then (p ->> 'periodStart')::smallint else period_start end,
        period_end = case when p ? 'periodEnd' then (p ->> 'periodEnd')::smallint else period_end end,
        source_reference = s.source_reference
      where id = new_id;
    else
      update public.train_formations set
        service_name = case when p ? 'serviceName' then p ->> 'serviceName' else service_name end,
        valid_from = case when p ? 'validFrom' then (p ->> 'validFrom')::date else valid_from end,
        notes = case when p ? 'notes' then p ->> 'notes' else notes end,
        source_reference = s.source_reference
      where id = new_id;
    end if;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Entitas target tidak ditemukan' using errcode = 'P0002'; end if;
  else
    if et = 'locomotive' then
      insert into public.locomotives (loco_number, class, loco_type, manufacturer, build_year, depot, operator, operational_status, livery_id, notes, source_reference)
      values (p ->> 'number', p ->> 'class', coalesce(p ->> 'locoType', 'unknown'), p ->> 'manufacturer', (p ->> 'buildYear')::smallint,
              p ->> 'depot', p ->> 'operator', p ->> 'operationalStatus', v_liv, p ->> 'notes', s.source_reference)
      returning id into new_id;
    elsif et = 'rolling_stock' then
      v_cat := case s.module::text when 'inspection_special' then p ->> 'kind' else s.module::text end;
      if v_cat is null or v_cat not in ('passenger', 'dining', 'generator', 'baggage', 'freight', 'inspection', 'special') then
        raise exception 'Kategori sarana tidak jelas (modul inspeksi/khusus wajib mengisi "kind")' using errcode = '22023';
      end if;
      insert into public.rolling_stock_units (category, unit_number, class, manufacturer, build_year, operator, operational_status, livery_id, notes, source_reference)
      values (v_cat, p ->> 'number', p ->> 'class', p ->> 'manufacturer', (p ->> 'buildYear')::smallint,
              p ->> 'operator', p ->> 'operationalStatus', v_liv, p ->> 'notes', s.source_reference)
      returning id into new_id;
    elsif et = 'livery' then
      insert into public.liveries (name, description, period_start, period_end, source_reference)
      values (p ->> 'name', p ->> 'description', (p ->> 'periodStart')::smallint, (p ->> 'periodEnd')::smallint, s.source_reference)
      returning id into new_id;
    else
      if p ? 'locomotive' then
        select id into v_loco from public.locomotives where number_normalized = private.norm_number(p ->> 'locomotive') and archived_at is null;
        if v_loco is null then v_warn := array_append(v_warn, ('lokomotif "' || (p ->> 'locomotive') || '" tidak ditemukan; tidak ditautkan')); end if;
      end if;
      insert into public.train_formations (name, service_name, locomotive_id, valid_from, notes, source_reference)
      values (p ->> 'name', p ->> 'serviceName', v_loco, (p ->> 'validFrom')::date, p ->> 'notes', s.source_reference)
      returning id into new_id;
      if p ? 'cars' then
        for v_car in select jsonb_array_elements_text(p -> 'cars') loop
          select id into v_cid from public.rolling_stock_units where number_normalized = private.norm_number(v_car) and archived_at is null limit 1;
          if v_cid is null or v_cid = any (v_cars) then v_missing := v_missing + 1; v_warn := array_append(v_warn, ('kereta "' || v_car || '" tidak ditemukan/ganda')); else v_cars := v_cars || v_cid; end if;
        end loop;
        if v_missing = 0 and cardinality(v_cars) > 0 then
          perform public.set_formation_units(new_id, (select jsonb_agg(jsonb_build_object('position', i, 'rolling_stock_id', c) order by i) from unnest(v_cars) with ordinality as t(c, i)));
        elsif v_missing > 0 then
          v_warn := array_append(v_warn, 'susunan kereta tidak ditautkan (ada yang belum ditemukan)');
        end if;
      end if;
    end if;
  end if;

  update public.sensus_submissions set status = 'accepted', resulting_entity_type = et, resulting_entity_id = new_id,
         review_message = nullif(btrim(p_message), '') where id = s.id;
  return jsonb_build_object('status', 'accepted', 'entity_type', et, 'entity_id', new_id, 'replayed', false, 'warnings', to_jsonb(v_warn));
end;
$$;
revoke all on function public.sensus_accept(uuid, text, uuid, text) from public, anon;
grant execute on function public.sensus_accept(uuid, text, uuid, text) to authenticated;
