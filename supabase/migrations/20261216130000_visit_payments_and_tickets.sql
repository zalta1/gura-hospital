-- Pay for a visit, then receive an open ticket.
-- Money is stored in whole Kenyan shillings. 1 GR = 50 KSh.
-- Clients cannot insert tickets or mark a payment succeeded. The checkout
-- function opens a pending payment only after phone + national ID match the
-- signed-up chart. The service role settles it after a payment provider
-- confirms, and the test provider is not this function.

create type public.payment_provider as enum ('test', 'mpesa');
create type public.visit_payment_status as enum ('pending', 'succeeded', 'failed', 'cancelled');

create table public.visit_tariffs (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text not null,
  amount_ksh integer not null check (amount_ksh > 0 and amount_ksh % 50 = 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

comment on column public.visit_tariffs.amount_ksh is
  'Whole Kenyan shillings. 1 GR = 50 KSh, so the amount is a multiple of 50.';

create table public.visit_checkout_codes (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients (id) on delete cascade,
  code_hash bytea not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.visit_payments (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients (id) on delete restrict,
  tariff_id uuid not null references public.visit_tariffs (id) on delete restrict,
  amount_ksh integer not null check (amount_ksh > 0),
  provider public.payment_provider not null,
  status public.visit_payment_status not null default 'pending',
  provider_reference text,
  client_secret_hash bytea not null,
  checkout_by uuid references auth.users (id) on delete set null,
  failure_reason text,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

create table public.visit_tickets (
  id uuid primary key default gen_random_uuid(),
  public_code text not null unique,
  patient_id uuid not null references public.patients (id) on delete restrict,
  payment_id uuid not null unique references public.visit_payments (id) on delete restrict,
  tariff_id uuid not null references public.visit_tariffs (id) on delete restrict,
  status text not null default 'open' check (status = 'open'),
  issued_at timestamptz not null default now()
);

comment on table public.visit_tickets is
  'Open visit ticket. The code identifies the patient inside the hospital. Queue and booth are later steps.';

create index visit_payments_patient_idx on public.visit_payments (patient_id, created_at desc);
create index visit_tickets_patient_idx on public.visit_tickets (patient_id, issued_at desc);

alter table public.visit_tariffs enable row level security;
alter table public.visit_checkout_codes enable row level security;
alter table public.visit_payments enable row level security;
alter table public.visit_tickets enable row level security;

revoke all on public.visit_checkout_codes from public, anon, authenticated;
revoke insert, update, delete on public.visit_tariffs from public, anon;
grant insert, update, delete on public.visit_tariffs to authenticated;
revoke insert, update, delete on public.visit_payments from public, anon, authenticated;
revoke insert, update, delete on public.visit_tickets from public, anon, authenticated;

grant select on public.visit_tariffs to anon, authenticated;
grant select on public.visit_payments to authenticated;
grant select on public.visit_tickets to authenticated;
grant usage on type public.payment_provider to anon, authenticated, service_role;
grant usage on type public.visit_payment_status to anon, authenticated, service_role;

create policy "visit_tariffs_select_active"
  on public.visit_tariffs for select
  to anon, authenticated
  using (active is true);

create policy "visit_tariffs_admin_write"
  on public.visit_tariffs for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "visit_payments_select_own_or_hospital"
  on public.visit_payments for select
  to authenticated
  using (
    public.is_admin_or_staff()
    or exists (
      select 1 from public.patients p
      where p.id = visit_payments.patient_id
        and p.profile_id = auth.uid()
    )
  );

create policy "visit_tickets_select_own_or_hospital"
  on public.visit_tickets for select
  to authenticated
  using (
    public.is_admin_or_staff()
    or exists (
      select 1 from public.patients p
      where p.id = visit_tickets.patient_id
        and p.profile_id = auth.uid()
    )
  );

-- Direct writes are rejected unless the checkout or settle function has armed
-- this transaction. A client cannot set the flag and update in one PostgREST call.
create or replace function public.reject_direct_payment_write()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('gura.settle_payment', true), '') is distinct from 'on' then
    raise exception 'Payments and tickets are written only by the hospital payment functions'
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists visit_payments_no_direct_write on public.visit_payments;
create trigger visit_payments_no_direct_write
  before insert or update or delete on public.visit_payments
  for each row execute function public.reject_direct_payment_write();

drop trigger if exists visit_tickets_no_direct_write on public.visit_tickets;
create trigger visit_tickets_no_direct_write
  before insert or update or delete on public.visit_tickets
  for each row execute function public.reject_direct_payment_write();

create or replace function public.normalize_ke_phone(p_phone text)
returns text
language plpgsql
immutable
as $$
declare
  v_digits text;
begin
  v_digits := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  if length(v_digits) = 10 and left(v_digits, 1) = '0' then
    v_digits := '254' || substr(v_digits, 2);
  elsif length(v_digits) = 9 and left(v_digits, 1) in ('1', '7') then
    v_digits := '254' || v_digits;
  end if;
  if v_digits !~ '^254[17][0-9]{8}$' then
    return null;
  end if;
  return '+' || v_digits;
end;
$$;

create or replace function public.patient_phone_and_id_match(
  p_patient_id uuid,
  p_phone text,
  p_national_id text
) returns boolean
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_phone text := public.normalize_ke_phone(p_phone);
  v_national_id text := regexp_replace(coalesce(p_national_id, ''), '[^0-9]', '', 'g');
  v_hash text;
begin
  if v_phone is null then
    return false;
  end if;
  if coalesce(p_national_id, '') !~ '^[0-9[:space:]-]+$'
     or length(v_national_id) < 6
     or length(v_national_id) > 12 then
    return false;
  end if;
  select v.national_id_hash into v_hash
    from public.patient_identity_verifications v
   where v.patient_id = p_patient_id;
  if v_hash is null then
    return false;
  end if;
  return exists (
    select 1 from public.patients p
    where p.id = p_patient_id
      and p.phone = v_phone
  )
  and extensions.crypt(v_national_id, v_hash) is not distinct from v_hash;
end;
$$;

revoke all on function public.normalize_ke_phone(text) from public, anon, authenticated;
revoke all on function public.patient_phone_and_id_match(uuid, text, text) from public, anon, authenticated;
revoke all on function public.reject_direct_payment_write() from public, anon, authenticated;

create or replace function public.begin_visit_checkout(
  p_tariff_id uuid,
  p_phone text,
  p_national_id text,
  p_checkout_code text default null
)
returns table (
  payment_id uuid,
  client_secret text,
  amount_ksh integer,
  tariff_name text
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_patient uuid;
  v_user uuid := auth.uid();
  v_tariff public.visit_tariffs%rowtype;
  v_secret text;
  v_payment uuid;
  v_code text := nullif(upper(trim(coalesce(p_checkout_code, ''))), '');
begin
  select * into v_tariff
    from public.visit_tariffs t
   where t.id = p_tariff_id
     and t.active;
  if v_tariff.id is null then
    raise exception 'That visit is not available' using errcode = '22023';
  end if;

  if v_code is not null then
    select c.patient_id into v_patient
      from public.visit_checkout_codes c
     where c.code_hash = extensions.digest(v_code, 'sha256')
       and c.used_at is null
       and c.expires_at > now()
     for update;
    if v_patient is null then
      raise exception 'One-time code is invalid, expired, or already used' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.patients p
      where p.id = v_patient and p.profile_id is not null
    ) then
      raise exception 'Only patients who have signed up at the hospital can pay for a visit'
        using errcode = '42501';
    end if;
  else
    if v_user is null then
      raise exception 'Sign in with your hospital account or enter a one-time code'
        using errcode = '42501';
    end if;
    if public.current_role() is distinct from 'patient'::public.app_role then
      raise exception 'Sign in with the patient account linked to this hospital record'
        using errcode = '42501';
    end if;
    select p.id into v_patient
      from public.patients p
     where p.profile_id = v_user;
    if v_patient is null then
      raise exception 'This account is not linked to a hospital record yet. Activate it with the code from reception.'
        using errcode = '42501';
    end if;
  end if;

  if not public.patient_phone_and_id_match(v_patient, p_phone, p_national_id) then
    raise exception 'Phone number or ID number does not match the patient record'
      using errcode = '22023';
  end if;

  if v_code is not null then
    update public.visit_checkout_codes
       set used_at = now()
     where code_hash = extensions.digest(v_code, 'sha256')
       and used_at is null;
  end if;

  v_secret := encode(extensions.gen_random_bytes(32), 'hex');
  perform set_config('gura.settle_payment', 'on', true);

  insert into public.visit_payments (
    patient_id, tariff_id, amount_ksh, provider, status, client_secret_hash, checkout_by
  ) values (
    v_patient,
    v_tariff.id,
    v_tariff.amount_ksh,
    'test',
    'pending',
    extensions.digest(v_secret, 'sha256'),
    v_user
  )
  returning id into v_payment;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (
    v_user,
    'visit.payment_started',
    'visit_payments',
    v_payment,
    'Visit checkout started. National ID omitted.'
  );

  payment_id := v_payment;
  client_secret := v_secret;
  amount_ksh := v_tariff.amount_ksh;
  tariff_name := v_tariff.name;
  return next;
end;
$$;

create or replace function public.issue_visit_checkout_code(p_patient_id uuid)
returns table (
  checkout_code text,
  expires_at timestamptz
)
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
    raise exception 'Only hospital staff can issue a visit code' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.patients p
    where p.id = p_patient_id and p.profile_id is not null
  ) then
    raise exception 'Only a patient who has signed up at the hospital can receive a visit code'
      using errcode = 'P0002';
  end if;

  update public.visit_checkout_codes
     set used_at = now()
   where patient_id = p_patient_id
     and used_at is null;

  v_code := upper(encode(extensions.gen_random_bytes(12), 'hex'));
  insert into public.visit_checkout_codes (patient_id, code_hash, expires_at, created_by)
  values (p_patient_id, extensions.digest(v_code, 'sha256'), v_expires, auth.uid());

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (
    auth.uid(),
    'visit.checkout_code_issued',
    'patients',
    p_patient_id,
    'One-time visit code issued. The code is not stored in the audit log.'
  );

  checkout_code := v_code;
  expires_at := v_expires;
  return next;
end;
$$;

-- Called only with the service role, after a payment provider has confirmed.
-- The client secret must match. Pending is the only state that becomes a ticket.
create or replace function public.settle_visit_payment(
  p_payment_id uuid,
  p_client_secret text,
  p_provider_reference text
)
returns table (
  ticket_id uuid,
  public_code text,
  amount_ksh integer,
  tariff_name text,
  issued_at timestamptz
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_payment public.visit_payments%rowtype;
  v_code text;
  v_ticket uuid;
  v_issued timestamptz;
  v_name text;
  v_attempt integer := 0;
begin
  if coalesce(trim(p_client_secret), '') = '' or coalesce(trim(p_provider_reference), '') = '' then
    raise exception 'Payment could not be confirmed' using errcode = '42501';
  end if;

  perform set_config('gura.settle_payment', 'on', true);

  select * into v_payment
    from public.visit_payments
   where id = p_payment_id
   for update;

  if v_payment.id is null
     or v_payment.client_secret_hash is distinct from extensions.digest(p_client_secret, 'sha256') then
    raise exception 'Payment could not be confirmed' using errcode = '42501';
  end if;

  select t.name into v_name from public.visit_tariffs t where t.id = v_payment.tariff_id;

  if v_payment.status = 'succeeded' then
    select tk.id, tk.public_code, tk.issued_at
      into v_ticket, v_code, v_issued
      from public.visit_tickets tk
     where tk.payment_id = v_payment.id;
    ticket_id := v_ticket;
    public_code := v_code;
    amount_ksh := v_payment.amount_ksh;
    tariff_name := v_name;
    issued_at := v_issued;
    return next;
    return;
  end if;

  if v_payment.status is distinct from 'pending' then
    raise exception 'Payment could not be confirmed' using errcode = '42501';
  end if;

  update public.visit_payments
     set status = 'succeeded',
         provider_reference = trim(p_provider_reference),
         settled_at = now(),
         failure_reason = null
   where id = v_payment.id;

  loop
    v_attempt := v_attempt + 1;
    if v_attempt > 5 then
      raise exception 'Could not issue a visit ticket' using errcode = '55000';
    end if;
    v_code := 'GH-' || upper(substr(encode(extensions.gen_random_bytes(5), 'hex'), 1, 8));
    begin
      insert into public.visit_tickets (public_code, patient_id, payment_id, tariff_id)
      values (v_code, v_payment.patient_id, v_payment.id, v_payment.tariff_id)
      returning visit_tickets.id, visit_tickets.issued_at into v_ticket, v_issued;
      exit;
    exception when unique_violation then
      null;
    end;
  end loop;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (
    v_payment.checkout_by,
    'visit.ticket_issued',
    'visit_tickets',
    v_ticket,
    'Open ticket issued after a confirmed payment. National ID omitted.'
  );

  ticket_id := v_ticket;
  public_code := v_code;
  amount_ksh := v_payment.amount_ksh;
  tariff_name := v_name;
  issued_at := v_issued;
  return next;
end;
$$;

revoke all on function public.begin_visit_checkout(uuid, text, text, text) from public;
grant execute on function public.begin_visit_checkout(uuid, text, text, text) to anon, authenticated;

revoke all on function public.issue_visit_checkout_code(uuid) from public, anon;
grant execute on function public.issue_visit_checkout_code(uuid) to authenticated;

revoke all on function public.settle_visit_payment(uuid, text, text) from public, anon, authenticated;
grant execute on function public.settle_visit_payment(uuid, text, text) to service_role;

insert into public.visit_tariffs (id, code, name, description, amount_ksh)
values
  (
    '71000000-0000-0000-0000-000000000001',
    'general-consultation',
    'General consultation',
    'A standard outpatient visit at Gura Hospital.',
    1500
  ),
  (
    '71000000-0000-0000-0000-000000000002',
    'specialist-consultation',
    'Specialist consultation',
    'A visit with a specialist.',
    3000
  ),
  (
    '71000000-0000-0000-0000-000000000003',
    'follow-up',
    'Follow-up visit',
    'A return visit after an earlier consultation.',
    1000
  )
on conflict (code) do nothing;

notify pgrst, 'reload schema';
