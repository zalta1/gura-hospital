-- Kenya edition local development seed. Synthetic identity data only; no clinical
-- history, address, email, billing, or non-demo patient accounts are seeded here.
-- Patient phone values below are deterministic demo numbers generated from the
-- same 20-person Xtension Labs Care Connect seed used by the local demo store.
-- Do not use this seed or its demo accounts in a production deployment.

create extension if not exists pgcrypto with schema extensions;

create or replace function public._seed_user(
  p_id uuid,
  p_email text,
  p_password text,
  p_full_name text,
  p_role public.app_role
) returns void
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
begin
  if exists (select 1 from auth.users where id = p_id or email = p_email) then
    update auth.users
      set email = p_email,
          encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
          raw_user_meta_data = jsonb_build_object('full_name', p_full_name, 'role', p_role::text),
          updated_at = now()
      where id = p_id or email = p_email;
    update public.profiles
      set full_name = p_full_name, role = p_role, email = p_email
      where id = p_id or email = p_email;
    return;
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, recovery_token,
    email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated',
    p_email, extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}',
    jsonb_build_object('full_name', p_full_name, 'role', p_role::text),
    now(), now(), '', '', '', ''
  );

  insert into auth.identities (
    id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
  ) values (
    p_id, p_id, jsonb_build_object('sub', p_id::text, 'email', p_email),
    'email', p_id::text, now(), now(), now()
  );
end;
$$;

-- These credentials are for local development only.
select public._seed_user('11111111-1111-1111-1111-111111111111', 'admin@gurahospital.demo', 'DemoGura2026!', 'Gura Admin', 'admin');
select public._seed_user('22222222-2222-2222-2222-222222222222', 'priya.nair@gura.example', 'gura-staff-demo', 'Priya Nair', 'staff');
select public._seed_user('33333333-3333-3333-3333-333333333333', 'doctor@gura.example', 'gura-demo-2026', 'Amara Velloso, MD', 'doctor');
select public._seed_user('44444444-4444-4444-4444-444444444444', 'doctor2@gura.example', 'gura-demo-2026', 'Callum Whitfield, MD', 'doctor');
select public._seed_user('66666666-6666-6666-6666-666666666666', 'amina.wanjiru@patient.example', 'GuraPatient2026!', 'Amina Wanjiru', 'patient');
select public._seed_user('55555555-5555-5555-5555-555555555555', 'labtech@gura.example', 'gura-lab-demo', 'Wanjiku Otieno', 'lab');
select public._seed_user('77777777-7777-7777-7777-777777777777', 'senior.lab@gura.example', 'gura-lab-senior', 'David Kipchoge', 'lab');

update public.profiles set role = 'admin', full_name = 'Gura Admin' where id = '11111111-1111-1111-1111-111111111111';
update public.profiles set role = 'staff', full_name = 'Priya Nair' where id = '22222222-2222-2222-2222-222222222222';
update public.profiles set role = 'doctor', full_name = 'Amara Velloso, MD' where id = '33333333-3333-3333-3333-333333333333';
update public.profiles set role = 'doctor', full_name = 'Callum Whitfield, MD' where id = '44444444-4444-4444-4444-444444444444';
update public.profiles set role = 'patient', full_name = 'Amina Wanjiru' where id = '66666666-6666-6666-6666-666666666666';
update public.profiles set role = 'lab', full_name = 'Wanjiku Otieno' where id = '55555555-5555-5555-5555-555555555555';
update public.profiles set role = 'lab', full_name = 'David Kipchoge' where id = '77777777-7777-7777-7777-777777777777';

-- Preserve the existing doctor seed details exactly as they were.
insert into public.doctors (id, profile_id, name, specialty, office, phone, on_shift, slug, specialty_slug)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '33333333-3333-3333-3333-333333333333', 'Dr. Amara Velloso, MD, FACC', 'Cardiology', 'Heart Center 3F', '(555) 210-4471', true, 'amara-velloso', 'cardiology-electrophysiology'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '44444444-4444-4444-4444-444444444444', 'Dr. Callum Whitfield, MD, FACP', 'Internal Medicine', 'Pavilion A 1F', '(555) 210-3301', true, 'callum-whitfield', 'primary-care')
on conflict (id) do nothing;

update public.doctors set department_code = 'cardiology', on_shift = true where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
update public.doctors set department_code = 'general-consultation', on_shift = true where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

insert into public.staff (id, profile_id, name, role_title, department, shift_schedule, lab_level)
values
  ('55555555-5555-5555-5555-555555555551', '55555555-5555-5555-5555-555555555555', 'Wanjiku Otieno', 'Lab Technician', 'Laboratory', 'Day', 'technician'),
  ('77777777-7777-7777-7777-777777777771', '77777777-7777-7777-7777-777777777777', 'David Kipchoge', 'Senior Lab Technician', 'Laboratory', 'Day', 'senior')
on conflict (id) do update
  set profile_id = excluded.profile_id,
      name = excluded.name,
      role_title = excluded.role_title,
      department = excluded.department,
      lab_level = excluded.lab_level;

with seed(ordinal, first_name, last_name, dob, doctor_slug) as (
  values
  (1, 'Amina', 'Wanjiru', '1979-02-08'::date, 'amara-velloso'),
  (2, 'John', 'Kamau', '1968-03-14'::date, 'priya-santhanam'),
  (3, 'John', 'Kamau', '1981-11-02'::date, 'amara-velloso'),
  (4, 'John', 'Kamau', '1994-07-29'::date, 'yuki-tanabe'),
  (5, 'Baraka', 'Otieno', '1972-05-21'::date, 'desmond-okafor'),
  (6, 'Fatuma', 'Juma', '1986-09-03'::date, 'callum-whitfield'),
  (7, 'Mohammed', 'Ahmed', '1965-01-17'::date, 'amara-velloso'),
  (8, 'Mohamed', 'Ahmed', '1990-12-05'::date, 'june-castellanos'),
  (9, 'Mary', 'Njeri', '1975-05-12'::date, 'priya-santhanam'),
  (10, 'Hassan', 'Ali', '1970-08-23'::date, 'nikolai-brandt'),
  (11, 'Linet', 'Chebet', '1996-04-30'::date, 'aveline-rousseau'),
  (12, 'Joyce', 'Wambui', '1993-10-09'::date, 'yuki-tanabe'),
  (13, 'Wycliffe', 'Mwangi', '1983-06-14'::date, 'june-castellanos'),
  (14, 'Naomi', 'Kiprop', '1988-02-25'::date, 'reuben-ashford'),
  (15, 'Ibrahim', 'Maina', '1959-07-07'::date, 'elias-thornbury'),
  (16, 'Grace', 'Wanjiku', '1968-04-02'::date, 'priya-santhanam'),
  (17, 'Omar', 'Hassan', '1975-09-19'::date, 'amara-velloso'),
  (18, 'Lucy', 'Atieno', null, 'callum-whitfield'),
  (19, 'Paul', 'Kiprono', '1982-01-30'::date, 'priya-santhanam'),
  (20, 'Susan', 'Njeri', '1990-06-11'::date, 'yuki-tanabe')
), patient_rows as (
  select
    ordinal,
    first_name || ' ' || last_name as full_name,
    dob,
    doctor_slug,
    case when ordinal = 1 then '66666666-6666-6666-6666-666666666666'::uuid else null end as profile_id,
    '+2547' || lpad(ordinal::text, 2, '0') || lpad(((ordinal * 7919) % 1000000)::text, 6, '0') as phone
  from seed
)
insert into public.patients (id, full_name, dob, email, phone, address, insurance, assigned_doctor_id, profile_id)
select
  ('20000000-0000-0000-0000-' || lpad(ordinal::text, 12, '0'))::uuid,
  full_name,
  dob,
  null,
  phone,
  null,
  null,
  (select id from public.doctors where slug = patient_rows.doctor_slug order by created_at limit 1),
  profile_id
from patient_rows
on conflict (id) do update
  set profile_id = coalesce(public.patients.profile_id, excluded.profile_id);

-- Local demo only. Amina Wanjiru's chart phone is +254701007919.
-- The national ID 30000001 is synthetic and is stored as a salted hash.
insert into public.patient_identity_verifications (patient_id, national_id_hash, updated_by)
values (
  '20000000-0000-0000-0000-000000000001',
  extensions.crypt('30000001', extensions.gen_salt('bf', 12)),
  '66666666-6666-6666-6666-666666666666'
)
on conflict (patient_id) do update
  set national_id_hash = excluded.national_id_hash,
      updated_at = now(),
      updated_by = excluded.updated_by;

drop function if exists public._seed_user(uuid, text, text, text, public.app_role);
