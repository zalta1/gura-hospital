-- One-time patient activation codes. The code is returned to trusted staff once
-- for delivery through the local-only communication simulator.
create table if not exists public.patient_enrollment_codes (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id) on delete cascade,
  code_hash bytea not null unique,
  expires_at timestamptz not null,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  claimed_by uuid references auth.users(id) on delete set null
);

create unique index if not exists idx_patient_enrollment_pending
  on public.patient_enrollment_codes(patient_id, expires_at)
  where claimed_at is null;

alter table public.patient_enrollment_codes enable row level security;
revoke all on public.patient_enrollment_codes from anon, authenticated;

create or replace function public.issue_patient_enrollment_code(p_patient_id uuid)
returns table(enrollment_code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_role public.app_role;
  v_code text;
  v_expires timestamptz := now() + interval '24 hours';
begin
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('admin', 'staff') then
    raise exception 'Only hospital staff can issue patient enrollment codes' using errcode = '42501';
  end if;
  if not exists (select 1 from public.patients where id = p_patient_id) then
    raise exception 'Patient record not found' using errcode = 'P0002';
  end if;

  -- Invalidate any earlier unused invitation before issuing a replacement.
  update public.patient_enrollment_codes
     set claimed_at = now(), claimed_by = auth.uid()
   where patient_id = p_patient_id and claimed_at is null;

  v_code := upper(encode(extensions.gen_random_bytes(12), 'hex'));
  insert into public.patient_enrollment_codes(patient_id, code_hash, expires_at, created_by)
  values (p_patient_id, extensions.digest(v_code, 'sha256'), v_expires, auth.uid());
  insert into public.audit_log(actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'patient_enrollment_code_issued', 'patients', p_patient_id, 'One-time local enrollment code issued; secret omitted');

  return query select v_code, v_expires;
end;
$$;

create or replace function public.claim_patient_enrollment_code(p_code text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_patient_id uuid;
  v_role public.app_role;
begin
  if v_user is null then
    raise exception 'Sign in before activating a patient account' using errcode = '42501';
  end if;
  select role into v_role from public.profiles where id = v_user;
  if v_role is distinct from 'patient'::public.app_role then
    raise exception 'Only patient accounts can claim an enrollment code' using errcode = '42501';
  end if;

  select c.patient_id into v_patient_id
    from public.patient_enrollment_codes c
   where c.code_hash = extensions.digest(upper(trim(p_code)), 'sha256')
     and c.claimed_at is null and c.expires_at > now()
   for update;
  if v_patient_id is null then
    raise exception 'Enrollment code is invalid, expired, or already used' using errcode = '22023';
  end if;
  if exists (select 1 from public.patients where profile_id = v_user)
     or exists (select 1 from public.patients where id = v_patient_id and profile_id is not null) then
    raise exception 'This patient account or record is already linked' using errcode = '23505';
  end if;

  update public.patients set profile_id = v_user where id = v_patient_id;
  update public.patient_enrollment_codes
     set claimed_at = now(), claimed_by = v_user
   where code_hash = extensions.digest(upper(trim(p_code)), 'sha256');
  insert into public.audit_log(actor_id, action, target_table, target_id, detail)
  values (v_user, 'patient_portal_activated', 'patients', v_patient_id, 'Patient record linked through one-time enrollment code');
  return v_patient_id;
end;
$$;

revoke all on function public.issue_patient_enrollment_code(uuid) from public, anon;
revoke all on function public.claim_patient_enrollment_code(text) from public, anon;
grant execute on function public.issue_patient_enrollment_code(uuid) to authenticated;
grant execute on function public.claim_patient_enrollment_code(text) to authenticated;
