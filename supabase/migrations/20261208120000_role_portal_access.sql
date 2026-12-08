-- Shared Supabase identity for role-specific Gura Hospital portals.
-- Field-level encryption for diagnosis and lab data is intentionally deferred.

alter table public.patients
  add column if not exists profile_id uuid references public.profiles(id) on delete set null;

create unique index if not exists idx_patients_profile_id_unique
  on public.patients(profile_id)
  where profile_id is not null;

-- User metadata is user-controlled. New accounts always begin as patients;
-- staff, doctor, and admin roles are provisioned by trusted server-side code.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email, 'user'), '@', 1)),
    'patient'
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(excluded.full_name, ''), public.profiles.full_name);
  return new;
end;
$$;

-- A user's profile role is not editable through the public client API.
drop policy if exists "profiles_update_own_or_admin" on public.profiles;
create policy "profiles_update_own_name"
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

revoke update on public.profiles from anon, authenticated;
grant update (full_name) on public.profiles to authenticated;

-- Patients may read their own identity and care records after a trusted account
-- link has been attached to their patient record.
create policy "patients_select_linked_patient"
  on public.patients for select to authenticated
  using (profile_id = auth.uid());

create policy "appointments_select_linked_patient"
  on public.appointments for select to authenticated
  using (
    exists (
      select 1 from public.patients p
      where p.id = appointments.patient_id and p.profile_id = auth.uid()
    )
  );

create policy "reports_select_linked_patient"
  on public.patient_reports for select to authenticated
  using (
    exists (
      select 1 from public.patients p
      where p.id = patient_reports.patient_id and p.profile_id = auth.uid()
    )
  );

create policy "meds_select_linked_patient"
  on public.medication_plans for select to authenticated
  using (
    exists (
      select 1 from public.patients p
      where p.id = medication_plans.patient_id and p.profile_id = auth.uid()
    )
  );

create policy "reminders_select_linked_patient"
  on public.ai_reminders for select to authenticated
  using (
    exists (
      select 1 from public.patients p
      where p.id = ai_reminders.patient_id and p.profile_id = auth.uid()
    )
  );

create policy "followups_select_linked_patient"
  on public.ai_followups for select to authenticated
  using (
    exists (
      select 1 from public.patients p
      where p.id = ai_followups.patient_id and p.profile_id = auth.uid()
    )
  );

create policy "activity_select_linked_patient"
  on public.ai_activity for select to authenticated
  using (
    exists (
      select 1 from public.patients p
      where p.id = ai_activity.patient_id and p.profile_id = auth.uid()
    )
  );

create policy "billing_select_linked_patient"
  on public.billing_records for select to authenticated
  using (
    exists (
      select 1 from public.patients p
      where p.id = billing_records.patient_id and p.profile_id = auth.uid()
    )
  );
