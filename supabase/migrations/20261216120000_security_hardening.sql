-- Close the holes that let a caller overwrite another patient's chart, forge
-- the audit log, read an unapproved visit report, or read every diagnosis.
-- Writes to the audit log happen inside the database (triggers and security
-- definer functions). The browser cannot insert, edit, or delete those rows,
-- and it cannot choose the actor.

-- ---------------------------------------------------------------------------
-- Audit log: append-only, and not writable by anon or authenticated clients.
-- ---------------------------------------------------------------------------

drop policy if exists "audit_insert_authenticated" on public.audit_log;

revoke insert, update, delete on public.audit_log from public, anon, authenticated;

revoke all on function public.write_audit(text, text, uuid, text) from public, anon, authenticated;

create or replace function public.audit_log_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Audit log entries cannot be changed or deleted' using errcode = '42501';
end;
$$;

drop trigger if exists audit_log_no_update on public.audit_log;
create trigger audit_log_no_update
  before update or delete on public.audit_log
  for each row execute function public.audit_log_immutable();

create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_action text;
begin
  if tg_op = 'DELETE' then
    v_id := old.id;
  else
    v_id := new.id;
  end if;

  v_action := tg_table_name || '.' || lower(tg_op);
  if tg_table_name = 'patient_reports' and tg_op = 'UPDATE'
     and new.approved_by_doctor is true
     and old.approved_by_doctor is distinct from true then
    v_action := 'report.approve';
  elsif tg_table_name = 'patient_reports' then
    v_action := 'report.save';
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), v_action, tg_table_name, v_id, 'Recorded by the database');

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.audit_row_change() from public, anon, authenticated;
revoke all on function public.audit_log_immutable() from public, anon, authenticated;

drop trigger if exists patient_reports_audit on public.patient_reports;
create trigger patient_reports_audit
  after insert or update or delete on public.patient_reports
  for each row execute function public.audit_row_change();

drop trigger if exists medication_plans_audit on public.medication_plans;
create trigger medication_plans_audit
  after insert or update or delete on public.medication_plans
  for each row execute function public.audit_row_change();

drop trigger if exists patients_audit on public.patients;
create trigger patients_audit
  after update on public.patients
  for each row execute function public.audit_row_change();

-- An AI draft cannot be born already approved. The doctor approves it with a
-- later update, and that is the only state a patient is allowed to read.
create or replace function public.force_ai_draft_unapproved()
returns trigger
language plpgsql
as $$
begin
  if new.ai_drafted is true and tg_op = 'INSERT' then
    new.approved_by_doctor := false;
  end if;
  return new;
end;
$$;

drop trigger if exists patient_reports_ai_draft_unapproved on public.patient_reports;
create trigger patient_reports_ai_draft_unapproved
  before insert on public.patient_reports
  for each row execute function public.force_ai_draft_unapproved();

-- ---------------------------------------------------------------------------
-- Clinical rows. Reception staff do not read diagnoses, notes, vitals, or
-- medication plans. A doctor reads and writes only their own patients.
-- A patient reads their own report only after a doctor has approved it.
-- ---------------------------------------------------------------------------

drop policy if exists "reports_select" on public.patient_reports;
create policy "reports_select"
  on public.patient_reports for select
  to authenticated
  using (
    public.is_admin()
    or doctor_id = public.current_doctor_id()
    or public.doctor_owns_patient(patient_id)
  );

drop policy if exists "reports_select_linked_patient" on public.patient_reports;
create policy "reports_select_linked_patient"
  on public.patient_reports for select
  to authenticated
  using (
    approved_by_doctor is true
    and exists (
      select 1 from public.patients p
      where p.id = patient_reports.patient_id
        and p.profile_id = auth.uid()
    )
  );

drop policy if exists "reports_insert_doctor" on public.patient_reports;
create policy "reports_insert_doctor"
  on public.patient_reports for insert
  to authenticated
  with check (
    public.is_admin()
    or (
      doctor_id = public.current_doctor_id()
      and public.doctor_owns_patient(patient_id)
    )
  );

drop policy if exists "reports_update_doctor" on public.patient_reports;
create policy "reports_update_doctor"
  on public.patient_reports for update
  to authenticated
  using (
    public.is_admin()
    or (
      doctor_id = public.current_doctor_id()
      and public.doctor_owns_patient(patient_id)
    )
  )
  with check (
    public.is_admin()
    or (
      doctor_id = public.current_doctor_id()
      and public.doctor_owns_patient(patient_id)
    )
  );

drop policy if exists "meds_select" on public.medication_plans;
create policy "meds_select"
  on public.medication_plans for select
  to authenticated
  using (
    public.is_admin()
    or doctor_id = public.current_doctor_id()
    or public.doctor_owns_patient(patient_id)
  );

drop policy if exists "meds_insert_doctor" on public.medication_plans;
create policy "meds_insert_doctor"
  on public.medication_plans for insert
  to authenticated
  with check (
    public.is_admin()
    or (
      doctor_id = public.current_doctor_id()
      and public.doctor_owns_patient(patient_id)
    )
  );

drop policy if exists "meds_update_doctor" on public.medication_plans;
create policy "meds_update_doctor"
  on public.medication_plans for update
  to authenticated
  using (
    public.is_admin()
    or (
      doctor_id = public.current_doctor_id()
      and public.doctor_owns_patient(patient_id)
    )
  )
  with check (
    public.is_admin()
    or (
      doctor_id = public.current_doctor_id()
      and public.doctor_owns_patient(patient_id)
    )
  );

drop policy if exists "reminders_select" on public.ai_reminders;
create policy "reminders_select"
  on public.ai_reminders for select
  to authenticated
  using (
    public.is_admin()
    or public.doctor_owns_patient(patient_id)
    or exists (
      select 1 from public.medication_plans mp
      where mp.id = medication_plan_id
        and mp.doctor_id = public.current_doctor_id()
    )
  );

drop policy if exists "reminders_insert_doctor" on public.ai_reminders;
create policy "reminders_insert_doctor"
  on public.ai_reminders for insert
  to authenticated
  with check (public.is_admin() or public.doctor_owns_patient(patient_id));

drop policy if exists "reminders_update" on public.ai_reminders;
create policy "reminders_update"
  on public.ai_reminders for update
  to authenticated
  using (public.is_admin() or public.doctor_owns_patient(patient_id))
  with check (public.is_admin() or public.doctor_owns_patient(patient_id));

drop policy if exists "followups_select" on public.ai_followups;
create policy "followups_select"
  on public.ai_followups for select
  to authenticated
  using (
    public.is_admin()
    or doctor_id = public.current_doctor_id()
    or public.doctor_owns_patient(patient_id)
  );

drop policy if exists "followups_insert_doctor" on public.ai_followups;
create policy "followups_insert_doctor"
  on public.ai_followups for insert
  to authenticated
  with check (
    public.is_admin()
    or (
      doctor_id = public.current_doctor_id()
      and public.doctor_owns_patient(patient_id)
    )
  );

drop policy if exists "followups_update" on public.ai_followups;
create policy "followups_update"
  on public.ai_followups for update
  to authenticated
  using (
    public.is_admin()
    or (
      doctor_id = public.current_doctor_id()
      and public.doctor_owns_patient(patient_id)
    )
  )
  with check (
    public.is_admin()
    or (
      doctor_id = public.current_doctor_id()
      and public.doctor_owns_patient(patient_id)
    )
  );

drop policy if exists "ai_activity_select" on public.ai_activity;
create policy "ai_activity_select"
  on public.ai_activity for select
  to authenticated
  using (
    public.is_admin()
    or (patient_id is not null and public.doctor_owns_patient(patient_id))
  );

drop policy if exists "ai_activity_insert_staff" on public.ai_activity;
create policy "ai_activity_insert_clinical"
  on public.ai_activity for insert
  to authenticated
  with check (
    public.is_admin()
    or (patient_id is not null and public.doctor_owns_patient(patient_id))
  );

-- Direct chart edits. Staff still read identity rows for enrollment, and the
-- enrollment function (not a free update) is what records a phone number.
drop policy if exists "patients_update_admin_staff_doctor" on public.patients;
create policy "patients_update_admin_or_assigned_doctor"
  on public.patients for update
  to authenticated
  using (
    public.is_admin()
    or assigned_doctor_id = public.current_doctor_id()
  )
  with check (
    public.is_admin()
    or assigned_doctor_id = public.current_doctor_id()
  );

drop policy if exists "patients_write_admin_staff" on public.patients;
create policy "patients_insert_admin_staff"
  on public.patients for insert
  to authenticated
  with check (
    public.is_admin_or_staff()
    and (profile_id is null or public.is_admin())
  );

revoke insert, update, delete on public.patients from anon;
revoke insert, update, delete on public.patient_reports from anon;
revoke insert, update, delete on public.medication_plans from anon;
revoke insert, update, delete on public.ai_reminders from anon;
revoke insert, update, delete on public.ai_followups from anon;
revoke insert, update, delete on public.ai_activity from anon;
revoke delete on public.patients, public.patient_reports, public.medication_plans from authenticated;

-- ---------------------------------------------------------------------------
-- Public email booking used to update an existing chart (name, phone, date of
-- birth) whenever the email matched. That path is closed.
-- ---------------------------------------------------------------------------

create or replace function public.submit_booking(
  p_full_name text,
  p_email text,
  p_phone text,
  p_reason text,
  p_dob text default null,
  p_insurance text default null,
  p_preferred_specialty text default null,
  p_visit_preference text default 'in-person',
  p_doctor_slug text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'Public booking by email is closed. Sign in, or use a one-time code, and pay for a visit ticket.'
    using errcode = '42501';
end;
$$;

revoke all on function public.submit_booking(text, text, text, text, text, text, text, text, text) from public, anon, authenticated;

-- Notification attempts are written by the server with the service role.
drop policy if exists "notifications_log_insert" on public.notifications_log;
revoke insert, update, delete on public.notifications_log from public, anon, authenticated;

notify pgrst, 'reload schema';
