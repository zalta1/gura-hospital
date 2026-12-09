-- Keep national ID verification material separate from chart rows. Store a
-- salted bcrypt verifier only; never persist the national ID in plaintext.
create table if not exists public.patient_identity_verifications (
  patient_id uuid primary key references public.patients(id) on delete cascade,
  national_id_hash text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id) on delete restrict
);

alter table public.patient_identity_verifications enable row level security;
revoke all on public.patient_identity_verifications from public, anon, authenticated;

drop function if exists public.issue_patient_enrollment_code(uuid);
drop function if exists public.claim_patient_enrollment_code(text);

create or replace function public.issue_patient_enrollment_code(
  p_patient_id uuid,
  p_phone text,
  p_national_id text
)
returns table(enrollment_code text, expires_at timestamptz, delivery_phone text)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_role public.app_role;
  v_code text;
  v_expires timestamptz := now() + interval '24 hours';
  v_phone_digits text;
  v_phone text;
  v_national_id text;
begin
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('admin', 'staff') then
    raise exception 'Only hospital staff can issue patient enrollment codes' using errcode = '42501';
  end if;

  v_phone_digits := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  if length(v_phone_digits) = 10 and left(v_phone_digits, 1) = '0' then
    v_phone_digits := '254' || substr(v_phone_digits, 2);
  elsif length(v_phone_digits) = 9 and left(v_phone_digits, 1) in ('1', '7') then
    v_phone_digits := '254' || v_phone_digits;
  end if;
  if v_phone_digits !~ '^254[17][0-9]{8}$' then
    raise exception 'Enter a valid Kenyan mobile number' using errcode = '22023';
  end if;
  v_phone := '+' || v_phone_digits;

  v_national_id := regexp_replace(coalesce(p_national_id, ''), '[^0-9]', '', 'g');
  if coalesce(p_national_id, '') !~ '^[0-9[:space:]-]+$'
     or length(v_national_id) < 6 or length(v_national_id) > 12 then
    raise exception 'Enter a valid national ID number' using errcode = '22023';
  end if;
  if not exists (select 1 from public.patients where id = p_patient_id and profile_id is null) then
    raise exception 'Unlinked patient record not found' using errcode = 'P0002';
  end if;

  update public.patient_enrollment_codes
     set claimed_at = now(), claimed_by = auth.uid()
   where patient_id = p_patient_id and claimed_at is null;

  update public.patients set phone = v_phone where id = p_patient_id;
  insert into public.patient_identity_verifications(patient_id, national_id_hash, updated_at, updated_by)
  values (p_patient_id, extensions.crypt(v_national_id, extensions.gen_salt('bf', 12)), now(), auth.uid())
  on conflict (patient_id) do update
    set national_id_hash = excluded.national_id_hash,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by;

  v_code := upper(encode(extensions.gen_random_bytes(12), 'hex'));
  insert into public.patient_enrollment_codes(patient_id, code_hash, expires_at, created_by)
  values (p_patient_id, extensions.digest(v_code, 'sha256'), v_expires, auth.uid());
  insert into public.audit_log(actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'patient_enrollment_code_issued', 'patients', p_patient_id, 'One-time code sent to the verified chart phone; national ID omitted');

  return query select v_code, v_expires, v_phone;
end;
$$;

create or replace function public.claim_patient_enrollment_code(
  p_code text,
  p_phone text,
  p_national_id text
)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_patient_id uuid;
  v_role public.app_role;
  v_id_hash text;
  v_phone_digits text;
  v_phone text;
  v_national_id text;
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

  v_phone_digits := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  if length(v_phone_digits) = 10 and left(v_phone_digits, 1) = '0' then
    v_phone_digits := '254' || substr(v_phone_digits, 2);
  elsif length(v_phone_digits) = 9 and left(v_phone_digits, 1) in ('1', '7') then
    v_phone_digits := '254' || v_phone_digits;
  end if;
  v_phone := case when v_phone_digits ~ '^254[17][0-9]{8}$' then '+' || v_phone_digits else '' end;
  v_national_id := regexp_replace(coalesce(p_national_id, ''), '[^0-9]', '', 'g');

  select v.national_id_hash into v_id_hash
    from public.patient_identity_verifications v where v.patient_id = v_patient_id;
  if v_phone = '' or coalesce(p_national_id, '') !~ '^[0-9[:space:]-]+$'
     or length(v_national_id) < 6 or length(v_national_id) > 12
     or not exists (select 1 from public.patients p where p.id = v_patient_id and p.phone = v_phone)
     or v_id_hash is null
     or extensions.crypt(v_national_id, v_id_hash) is distinct from v_id_hash then
    raise exception 'Phone number or ID number does not match the patient record' using errcode = '22023';
  end if;

  update public.patients set profile_id = v_user where id = v_patient_id;
  update public.patient_enrollment_codes
     set claimed_at = now(), claimed_by = v_user
   where code_hash = extensions.digest(upper(trim(p_code)), 'sha256');
  insert into public.audit_log(actor_id, action, target_table, target_id, detail)
  values (v_user, 'patient_portal_activated', 'patients', v_patient_id, 'Patient verified phone and national ID; ID omitted');
  return v_patient_id;
end;
$$;

revoke all on function public.issue_patient_enrollment_code(uuid, text, text) from public, anon;
revoke all on function public.claim_patient_enrollment_code(text, text, text) from public, anon;
grant execute on function public.issue_patient_enrollment_code(uuid, text, text) to authenticated;
grant execute on function public.claim_patient_enrollment_code(text, text, text) to authenticated;
