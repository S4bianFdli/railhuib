-- Moderator boleh MELIHAT antrean Sensus dan MENOLAK / MEMINTA PERBAIKAN. Menerima/menggabung (sensus_accept) dan penilaian komunitas tetap khusus Admin.
alter policy sensus_sub_select_auth on public.sensus_submissions
  using (status = 'accepted'::public.sensus_status or submitted_by = (select auth.uid()) or (select private.is_staff()));
alter policy sensus_attach_select_auth on public.sensus_attachments
  using (visible or uploaded_by = (select auth.uid()) or (select private.is_staff()));
alter policy sensus_dup_select on public.sensus_duplicate_candidates
  using ((select private.is_staff()) or exists (select 1 from public.sensus_submissions s where s.id = sensus_duplicate_candidates.submission_id and s.submitted_by = (select auth.uid())));
alter policy sensus_events_select on public.sensus_events
  using (actor_id = (select auth.uid()) or (select private.is_staff()));
alter policy sensus_reports_select on public.sensus_reports
  using (reporter_id = (select auth.uid()) or (select private.is_staff()));
alter policy sensus_ai_select on public.sensus_ai_runs
  using (requested_by = (select auth.uid()) or (select private.is_staff()));
alter policy sensus_photos_select on storage.objects
  using (bucket_id = 'sensus-photos' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_staff())));

-- Staf hanya boleh mengubah pengajuan berstatus 'submitted' menjadi 'rejected' atau 'needs_info' (tidak bisa 'accepted').
drop policy if exists sensus_sub_update_staff on public.sensus_submissions;
create policy sensus_sub_update_staff on public.sensus_submissions for update to authenticated
  using ((select private.is_staff()) and status = 'submitted'::public.sensus_status)
  with check ((select private.is_staff()) and status in ('rejected'::public.sensus_status, 'needs_info'::public.sensus_status));

drop policy if exists sensus_reports_update_staff on public.sensus_reports;
create policy sensus_reports_update_staff on public.sensus_reports for update to authenticated
  using ((select private.is_staff())) with check ((select private.is_staff()));

-- Trigger: staf (moderator) boleh mengubah 'submitted' -> 'rejected'/'needs_info' (hanya status & pesan tinjauan). Selain itu perilaku lama tidak berubah.
create or replace function private.sensus_before_write()
 returns trigger language plpgsql set search_path to '' as $function$
declare
  v_admin boolean := (select private.is_admin());
  v_uid uuid := (select auth.uid());
  v_staff_review boolean := false;
begin
  if tg_op = 'INSERT' then
    new.submitted_by := coalesce(new.submitted_by, v_uid);
    if v_uid is null or new.submitted_by is distinct from v_uid then
      raise exception 'Pengajuan hanya atas nama akun sendiri' using errcode = '42501';
    end if;
    if new.status not in ('draft', 'submitted') then
      raise exception 'Pengajuan baru harus draft atau submitted' using errcode = '22023';
    end if;
    new.reviewed_by := null; new.reviewed_at := null; new.review_message := null;
    new.resulting_entity_type := null; new.resulting_entity_id := null;
    new.contributor_name := (select left(coalesce(p.display_name, 'Anonim'), 80) from public.profiles p where p.id = v_uid);
    if not v_admin and (select count(*) from public.sensus_submissions s
         where s.submitted_by = v_uid and s.created_at > now() - interval '24 hours') >= 30 then
      raise exception 'Batas 30 pengajuan per 24 jam tercapai' using errcode = '54000';
    end if;
    if new.status = 'submitted' then new.submitted_at := now(); end if;
  else
    v_staff_review := not v_admin and (select private.is_staff()) and old.status = 'submitted'
      and new.status in ('rejected', 'needs_info') and old.submitted_by is distinct from v_uid;
    if v_staff_review then
      if new.public_id is distinct from old.public_id or new.submitted_by is distinct from old.submitted_by
         or new.contributor_name is distinct from old.contributor_name or new.idempotency_key is distinct from old.idempotency_key
         or new.module is distinct from old.module or new.action is distinct from old.action
         or new.resulting_entity_id is distinct from old.resulting_entity_id
         or new.resulting_entity_type is distinct from old.resulting_entity_type
         or new.created_at is distinct from old.created_at
         or new.payload is distinct from old.payload or new.source_reference is distinct from old.source_reference
         or new.unknown_fields is distinct from old.unknown_fields or new.observed_on is distinct from old.observed_on
         or new.observed_location is distinct from old.observed_location or new.evidence_note is distinct from old.evidence_note
         or new.target_entity_id is distinct from old.target_entity_id or new.target_entity_type is distinct from old.target_entity_type then
        raise exception 'Moderator hanya boleh mengubah status dan pesan tinjauan' using errcode = '42501';
      end if;
      new.reviewed_by := v_uid; new.reviewed_at := now();
    elsif not v_admin then
      if old.submitted_by is distinct from v_uid then
        raise exception 'Bukan pengajuan Anda' using errcode = '42501';
      end if;
      if new.public_id is distinct from old.public_id or new.submitted_by is distinct from old.submitted_by
         or new.contributor_name is distinct from old.contributor_name or new.idempotency_key is distinct from old.idempotency_key
         or new.module is distinct from old.module or new.action is distinct from old.action
         or new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at
         or new.review_message is distinct from old.review_message
         or new.resulting_entity_id is distinct from old.resulting_entity_id
         or new.resulting_entity_type is distinct from old.resulting_entity_type
         or new.created_at is distinct from old.created_at then
        raise exception 'Kolom ini tidak dapat diubah oleh kontributor' using errcode = '42501';
      end if;
      if new.status is distinct from old.status and not (
           (old.status in ('draft', 'needs_info') and new.status = 'submitted')
        or (old.status in ('draft', 'needs_info', 'submitted') and new.status = 'withdrawn')) then
        raise exception 'Transisi status % -> % tidak diizinkan', old.status, new.status using errcode = '42501';
      end if;
      if old.status not in ('draft', 'needs_info') and (
           new.payload is distinct from old.payload or new.source_reference is distinct from old.source_reference
           or new.unknown_fields is distinct from old.unknown_fields or new.observed_on is distinct from old.observed_on
           or new.observed_location is distinct from old.observed_location or new.evidence_note is distinct from old.evidence_note
           or new.target_entity_id is distinct from old.target_entity_id or new.target_entity_type is distinct from old.target_entity_type) then
        raise exception 'Isi pengajuan terkunci setelah dikirim' using errcode = '42501';
      end if;
      if new.status = 'submitted' and old.status is distinct from 'submitted' then new.submitted_at := now(); end if;
    else
      if new.status is distinct from old.status and not (
           (old.status = 'submitted' and new.status in ('accepted', 'rejected', 'needs_info', 'merged'))
        or (old.status = 'needs_info' and new.status in ('rejected', 'withdrawn'))
        or (old.status in ('draft', 'needs_info') and new.status = 'submitted' and old.submitted_by = v_uid)) then
        raise exception 'Transisi status % -> % tidak diizinkan', old.status, new.status using errcode = '42501';
      end if;
      if new.status is distinct from old.status and new.status in ('accepted', 'rejected', 'needs_info', 'merged') then
        new.reviewed_by := v_uid; new.reviewed_at := now();
      end if;
      if new.status = 'submitted' and old.status is distinct from 'submitted' then new.submitted_at := now(); end if;
    end if;
  end if;
  new.content_hash := md5(new.module::text || '|' || new.action::text || '|' || coalesce(new.target_entity_id::text, '') || '|' || new.payload::text);
  new.updated_at := now();
  return new;
end;
$function$;
