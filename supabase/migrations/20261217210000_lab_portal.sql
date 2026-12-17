-- Laboratory portal for the Kenyan edition.
-- Orders stay on the existing visit ticket (RA- / BS-). A lab payment never
-- issues a second ticket. Clients cannot write these tables directly.
-- Patients cannot read lab_results until a doctor has approved the release.
-- Laboratory staff cannot read diagnoses or clinical notes. Admins can change
-- the price list and see counts, and cannot read results, reports, or vitals.

-- ---------------------------------------------------------------------------
-- Queue placement and staff level
-- ---------------------------------------------------------------------------

alter table public.doctors
  add column if not exists department_code text;

alter table public.staff
  add column if not exists lab_level text;

alter table public.staff
  drop constraint if exists staff_lab_level_check;
alter table public.staff
  add constraint staff_lab_level_check check (lab_level is null or lab_level in ('technician', 'senior'));

alter table public.queue_entries
  add column if not exists queue_sort timestamptz;

update public.queue_entries
   set queue_sort = created_at
 where queue_sort is null;

alter table public.queue_entries
  alter column queue_sort set default now();

alter table public.queue_entries
  alter column queue_sort set not null;

create index if not exists queue_entries_waiting_sort_idx
  on public.queue_entries (department_code, queue_sort, created_at)
  where status = 'waiting';

-- ---------------------------------------------------------------------------
-- Catalog, orders, versioned results, payments, alerts
-- ---------------------------------------------------------------------------

create table public.lab_tests (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  caution_note text,
  unit text,
  reference_range text,
  price_ksh integer not null check (price_ksh > 0 and price_ksh % 50 = 0),
  active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.lab_tests is
  'Outpatient laboratory catalog. Prices are whole shillings and multiples of 50 (1 GR = 50 KSh). Imaging is not part of this catalog.';

create table public.lab_orders (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.visit_tickets (id) on delete restrict,
  patient_id uuid not null references public.patients (id) on delete restrict,
  ordering_doctor_id uuid not null references public.doctors (id) on delete restrict,
  covering_doctor_id uuid references public.doctors (id) on delete set null,
  department_code text not null,
  priority text not null check (priority in ('routine', 'urgent')),
  clinical_note text,
  status text not null default 'awaiting_payment' check (status in (
    'awaiting_payment',
    'paid',
    'sample_collected',
    'sample_rejected',
    'in_progress',
    'correction_requested',
    'pending_senior_approval',
    'released_to_doctor',
    'released_to_patient'
  )),
  amount_ksh integer not null check (amount_ksh > 0 and amount_ksh % 50 = 0),
  sample_accession text unique,
  sample_collected_at timestamptz,
  sample_collected_by uuid references public.profiles (id) on delete set null,
  identity_confirmed_at timestamptz,
  rejection_reason text,
  submitted_at timestamptz,
  submitted_by uuid references public.profiles (id) on delete set null,
  senior_reviewed_by uuid references public.profiles (id) on delete set null,
  senior_reviewed_at timestamptz,
  senior_note text,
  released_to_doctor_at timestamptz,
  approved_by_doctor boolean not null default false,
  doctor_conclusion text,
  released_to_patient_at timestamptz,
  reviewed_by_doctor_id uuid references public.doctors (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.lab_orders is
  'A laboratory order for one existing visit ticket. Payment never mints another ticket. clinical_note and doctor_conclusion are hidden from the laboratory and from admins.';

create index lab_orders_ticket_idx on public.lab_orders (ticket_id, created_at desc);
create index lab_orders_patient_idx on public.lab_orders (patient_id, created_at desc);
create index lab_orders_status_idx on public.lab_orders (status, created_at desc);

create table public.lab_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.lab_orders (id) on delete restrict,
  test_id uuid not null references public.lab_tests (id) on delete restrict,
  price_ksh integer not null check (price_ksh > 0),
  created_at timestamptz not null default now(),
  unique (order_id, test_id)
);

create table public.lab_results (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.lab_orders (id) on delete restrict,
  order_item_id uuid not null references public.lab_order_items (id) on delete restrict,
  version integer not null check (version >= 1),
  value_text text not null,
  unit text,
  reference_range text,
  flag text not null check (flag in ('normal', 'low', 'high', 'critical')),
  entered_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (order_item_id, version)
);

comment on table public.lab_results is
  'Append-only result versions. A correction inserts a new version. Patients can read a row only after the doctor releases that order.';

create index lab_results_order_idx on public.lab_results (order_id, created_at);

create table public.lab_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.lab_orders (id) on delete restrict,
  amount_ksh integer not null check (amount_ksh > 0),
  provider public.payment_provider not null default 'test',
  channel text not null check (channel in ('doctor_prompt', 'patient_portal', 'reception', 'paybill')),
  status public.visit_payment_status not null default 'pending',
  provider_reference text,
  client_secret_hash bytea,
  checkout_by uuid references public.profiles (id) on delete set null,
  paybill_number text,
  account_reference text,
  failure_reason text,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

comment on table public.lab_payments is
  'Laboratory checkout. Cash is not a channel. Settling a row marks the order paid and does not create a visit ticket.';

create unique index lab_payments_one_success_idx
  on public.lab_payments (order_id)
  where status = 'succeeded';

create index lab_payments_order_idx on public.lab_payments (order_id, created_at desc);

create table public.lab_critical_alerts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.lab_orders (id) on delete restrict,
  result_id uuid not null unique references public.lab_results (id) on delete restrict,
  patient_id uuid not null references public.patients (id) on delete restrict,
  doctor_id uuid not null references public.doctors (id) on delete restrict,
  department_code text,
  acknowledged_by uuid references public.doctors (id) on delete set null,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.lab_critical_alerts is
  'Critical-value alert for the ordering doctor. The result value is not copied here.';

create sequence public.lab_accession_seq;

alter table public.ticket_sms_jobs
  add column if not exists lab_order_id uuid references public.lab_orders (id) on delete restrict;

do $$
declare
  r record;
begin
  for r in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'ticket_sms_jobs'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%kind%'
  loop
    execute format('alter table public.ticket_sms_jobs drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.ticket_sms_jobs
  add constraint ticket_sms_jobs_kind_check
  check (kind in ('ticket_assigned', 'about_to_be_called', 'results_ready'));

do $$
declare
  r record;
begin
  for r in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'ticket_events'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%event_type%'
  loop
    execute format('alter table public.ticket_events drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.ticket_events
  add constraint ticket_events_event_type_check
  check (event_type in (
    'issued',
    'queued',
    'status_changed',
    'speaker_announcement',
    'sms_queued',
    'vitals_recorded',
    'lab_called'
  ));

-- Fifteen common Kenyan outpatient tests. Imaging is intentionally absent.
insert into public.lab_tests (id, code, name, caution_note, unit, reference_range, price_ksh, sort_order)
values
  ('c1000000-0000-0000-0000-000000000001', 'fbc', 'Full Blood Count (FBC / CBC)', null, 'see report', 'Within laboratory reference intervals', 1000, 1),
  ('c1000000-0000-0000-0000-000000000002', 'malaria-bs', 'Malaria Blood Slide (Microscopy)', null, 'film', 'No malaria parasites seen', 600, 2),
  ('c1000000-0000-0000-0000-000000000003', 'malaria-rdt', 'Malaria Rapid Diagnostic Test (RDT)', null, 'result', 'Negative', 900, 3),
  ('c1000000-0000-0000-0000-000000000004', 'urinalysis', 'Urinalysis', null, 'see report', 'No abnormality detected', 500, 4),
  ('c1000000-0000-0000-0000-000000000005', 'stool', 'Stool Microscopy & Analysis', null, 'see report', 'No ova, cysts, or parasites seen', 1650, 5),
  ('c1000000-0000-0000-0000-000000000006', 'rbs-fbs', 'Random / Fasting Blood Sugar (RBS / FBS)', null, 'mmol/L', '3.9–7.8', 400, 6),
  ('c1000000-0000-0000-0000-000000000007', 'hba1c', 'HbA1c (3-Month Blood Sugar)', null, '%', '< 6.5', 2000, 7),
  ('c1000000-0000-0000-0000-000000000008', 'lipid', 'Lipid Profile', null, 'mmol/L', 'See laboratory intervals', 3500, 8),
  ('c1000000-0000-0000-0000-000000000009', 'lft', 'Liver Function Test (LFT)', null, 'U/L', 'See laboratory intervals', 3000, 9),
  ('c1000000-0000-0000-0000-00000000000a', 'uec', 'Kidney / Renal Function Test (UECs)', null, 'see report', 'See laboratory intervals', 1400, 10),
  ('c1000000-0000-0000-0000-00000000000b', 'pregnancy', 'Pregnancy Test (Urine hCG)', null, 'result', 'Negative', 500, 11),
  ('c1000000-0000-0000-0000-00000000000c', 'hiv-rapid', 'HIV Rapid Screening Test', 'A reactive screen needs confirmatory testing before anyone is told a diagnosis.', 'result', 'Non-reactive', 650, 12),
  ('c1000000-0000-0000-0000-00000000000d', 'blood-group', 'Blood Group & Rhesus Factor', null, 'group', 'ABO and Rh recorded', 500, 13),
  ('c1000000-0000-0000-0000-00000000000e', 'typhoid', 'Typhoid Antigen / Culture Screen', 'Widal is not a reliable standalone test for typhoid. This order is an antigen or culture screen and must be read with the clinical picture, not as a Widal titre.', 'result', 'Negative', 1200, 14),
  ('c1000000-0000-0000-0000-00000000000f', 'h-pylori', 'H. pylori Stool Antigen', null, 'result', 'Negative', 2400, 15)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Privileges and direct-write guard
-- ---------------------------------------------------------------------------

alter table public.lab_tests enable row level security;
alter table public.lab_orders enable row level security;
alter table public.lab_order_items enable row level security;
alter table public.lab_results enable row level security;
alter table public.lab_payments enable row level security;
alter table public.lab_critical_alerts enable row level security;

revoke all on public.lab_tests from public, anon, authenticated;
revoke all on public.lab_orders from public, anon, authenticated;
revoke all on public.lab_order_items from public, anon, authenticated;
revoke all on public.lab_results from public, anon, authenticated;
revoke all on public.lab_payments from public, anon, authenticated;
revoke all on public.lab_critical_alerts from public, anon, authenticated;
revoke all on sequence public.lab_accession_seq from public, anon, authenticated;

grant select on public.lab_tests to authenticated;
grant select (
  id, ticket_id, patient_id, ordering_doctor_id, covering_doctor_id, department_code,
  priority, status, amount_ksh, sample_accession, sample_collected_at, sample_collected_by,
  identity_confirmed_at, rejection_reason, submitted_at, submitted_by, senior_reviewed_by,
  senior_reviewed_at, released_to_doctor_at, approved_by_doctor, released_to_patient_at,
  reviewed_by_doctor_id, created_at, updated_at
) on public.lab_orders to authenticated;
grant select on public.lab_order_items to authenticated;
grant select on public.lab_results to authenticated;
grant select on public.lab_critical_alerts to authenticated;

grant select, insert, update, delete on public.lab_tests to service_role;
grant select, insert, update, delete on public.lab_orders to service_role;
grant select, insert, update, delete on public.lab_order_items to service_role;
grant select, insert, update, delete on public.lab_results to service_role;
grant select, insert, update, delete on public.lab_payments to service_role;
grant select, insert, update, delete on public.lab_critical_alerts to service_role;
grant usage, select on sequence public.lab_accession_seq to service_role;

create or replace function public.reject_direct_lab_write()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('gura.lab_write', true), '') is distinct from 'on' then
    raise exception 'Lab records are written only by hospital functions' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create or replace function public.reject_lab_result_change()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Lab results are versioned and cannot be overwritten' using errcode = '42501';
end;
$$;

drop trigger if exists lab_tests_no_direct_write on public.lab_tests;
create trigger lab_tests_no_direct_write
  before insert or update or delete on public.lab_tests
  for each row execute function public.reject_direct_lab_write();

drop trigger if exists lab_orders_no_direct_write on public.lab_orders;
create trigger lab_orders_no_direct_write
  before insert or update or delete on public.lab_orders
  for each row execute function public.reject_direct_lab_write();

drop trigger if exists lab_order_items_no_direct_write on public.lab_order_items;
create trigger lab_order_items_no_direct_write
  before insert or update or delete on public.lab_order_items
  for each row execute function public.reject_direct_lab_write();

drop trigger if exists lab_results_no_direct_write on public.lab_results;
create trigger lab_results_no_direct_write
  before insert or update or delete on public.lab_results
  for each row execute function public.reject_direct_lab_write();

drop trigger if exists lab_results_immutable on public.lab_results;
create trigger lab_results_immutable
  before update or delete on public.lab_results
  for each row execute function public.reject_lab_result_change();

drop trigger if exists lab_payments_no_direct_write on public.lab_payments;
create trigger lab_payments_no_direct_write
  before insert or update or delete on public.lab_payments
  for each row execute function public.reject_direct_lab_write();

drop trigger if exists lab_alerts_no_direct_write on public.lab_critical_alerts;
create trigger lab_alerts_no_direct_write
  before insert or update or delete on public.lab_critical_alerts
  for each row execute function public.reject_direct_lab_write();

revoke all on function public.reject_direct_lab_write() from public, anon, authenticated;
revoke all on function public.reject_lab_result_change() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.hospital_paybill_number()
returns text
language sql
immutable
as $$
  select '247247'::text;
$$;

comment on function public.hospital_paybill_number() is
  'Demonstration Paybill. The server shows MPESA_SHORTCODE when that credential is set.';

create or replace function public.current_lab_level()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select s.lab_level
    from public.staff s
    join public.profiles p on p.id = s.profile_id
   where s.profile_id = auth.uid()
     and p.role = 'lab'
   limit 1;
$$;

create or replace function public.lab_doctor_can_review(p_order_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
  v_me uuid;
  v_on boolean;
  v_dept text;
  v_ordering_on boolean;
begin
  if public.current_role() is distinct from 'doctor'::public.app_role then
    return false;
  end if;
  v_me := public.current_doctor_id();
  if v_me is null then
    return false;
  end if;
  select * into v_order from public.lab_orders where id = p_order_id;
  if v_order.id is null then
    return false;
  end if;
  if v_order.ordering_doctor_id = v_me or v_order.covering_doctor_id = v_me then
    return true;
  end if;
  select on_shift into v_ordering_on from public.doctors where id = v_order.ordering_doctor_id;
  if coalesce(v_ordering_on, false) then
    return false;
  end if;
  select on_shift, department_code into v_on, v_dept from public.doctors where id = v_me;
  if coalesce(v_on, false) is not true then
    return false;
  end if;
  return v_dept is not null and v_dept = v_order.department_code;
end;
$$;

create or replace function public.lab_arm_write()
returns void
language plpgsql
as $$
begin
  perform set_config('gura.lab_write', 'on', true);
end;
$$;

revoke all on function public.lab_arm_write() from public, anon, authenticated, service_role;

create or replace function public.lab_open_critical_alerts(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
begin
  perform public.lab_arm_write();
  select * into v_order from public.lab_orders where id = p_order_id;
  if v_order.id is null then
    return;
  end if;
  insert into public.lab_critical_alerts (order_id, result_id, patient_id, doctor_id, department_code)
  select v_order.id, r.id, v_order.patient_id, v_order.ordering_doctor_id, v_order.department_code
    from public.lab_results r
   where r.order_id = v_order.id
     and r.flag = 'critical'
     and r.version = (
       select max(r2.version) from public.lab_results r2 where r2.order_item_id = r.order_item_id
     )
     and not exists (select 1 from public.lab_critical_alerts a where a.result_id = r.id);
end;
$$;

revoke all on function public.lab_open_critical_alerts(uuid) from public, anon, authenticated, service_role;

create or replace function public.lab_mark_order_paid(p_order_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.lab_arm_write();
  update public.lab_orders
     set status = 'paid',
         updated_at = now()
   where id = p_order_id
     and status = 'awaiting_payment';
  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (p_actor, 'lab.payment_settled', 'lab_orders', p_order_id, 'Laboratory order paid. No visit ticket was issued.');
end;
$$;

revoke all on function public.lab_mark_order_paid(uuid, uuid) from public, anon, authenticated, service_role;

-- Waiting-bay order follows queue_sort so a returning patient can sit after
-- the next few people without changing the original ticket number.
create or replace function public.list_paid_ticket_queue(p_department text default null)
returns table (
  ticket_id uuid,
  public_code text,
  patient_name text,
  relationship text,
  dependent boolean,
  tariff_name text,
  department_code text,
  department_name text,
  channel text,
  status text,
  issued_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.current_role() is distinct from 'doctor'::public.app_role then
    raise exception 'Only a doctor can view the paid ticket queue' using errcode = '42501';
  end if;

  return query
  select
    t.id,
    t.public_code,
    p.full_name,
    t.relationship,
    t.dependent,
    tar.name,
    q.department_code,
    coalesce(tar.department_name, tar.name),
    t.channel,
    t.status,
    t.issued_at
  from public.queue_entries q
  join public.visit_tickets t on t.id = q.ticket_id
  join public.patients p on p.id = q.patient_id
  join public.visit_tariffs tar on tar.id = q.tariff_id
  where t.status in ('waiting', 'called', 'in_consultation')
    and (
      coalesce(trim(p_department), '') = ''
      or q.department_code = trim(p_department)
      or tar.code = trim(p_department)
    )
  order by
    case t.status when 'waiting' then 0 when 'called' then 1 else 2 end,
    q.queue_sort,
    t.issued_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- Catalog and ordering
-- ---------------------------------------------------------------------------

create or replace function public.list_lab_catalog()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to view the laboratory catalog' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id,
      'code', t.code,
      'name', t.name,
      'caution', t.caution_note,
      'unit', t.unit,
      'referenceRange', t.reference_range,
      'priceKsh', t.price_ksh
    ) order by t.sort_order, t.name)
    from public.lab_tests t
    where t.active
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_list_lab_tests()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_counts jsonb;
begin
  if public.current_role() is distinct from 'admin'::public.app_role then
    raise exception 'Only an administrator can open the laboratory price list' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'awaitingPayment', count(*) filter (where status = 'awaiting_payment'),
    'paid', count(*) filter (where status = 'paid'),
    'inLab', count(*) filter (where status in ('sample_collected', 'sample_rejected', 'in_progress', 'correction_requested', 'pending_senior_approval')),
    'withDoctor', count(*) filter (where status = 'released_to_doctor'),
    'released', count(*) filter (where status = 'released_to_patient'),
    'amountPaidKsh', coalesce((select sum(amount_ksh) from public.lab_payments where status = 'succeeded'), 0)
  ) into v_counts
  from public.lab_orders;

  return jsonb_build_object(
    'paybill', public.hospital_paybill_number(),
    'counts', v_counts,
    'tests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id,
        'code', t.code,
        'name', t.name,
        'caution', t.caution_note,
        'unit', t.unit,
        'referenceRange', t.reference_range,
        'priceKsh', t.price_ksh,
        'active', t.active
      ) order by t.sort_order, t.name)
      from public.lab_tests t
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_save_lab_test(
  p_id uuid,
  p_code text,
  p_name text,
  p_price_ksh integer,
  p_active boolean,
  p_caution text,
  p_unit text,
  p_reference_range text,
  p_password text
) returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_id uuid;
  v_code text := lower(trim(coalesce(p_code, '')));
  v_name text := trim(coalesce(p_name, ''));
begin
  if public.current_role() is distinct from 'admin'::public.app_role or auth.uid() is null then
    raise exception 'Only an administrator can change the laboratory price list' using errcode = '42501';
  end if;
  if coalesce(trim(p_password), '') = '' or not exists (
    select 1
      from auth.users u
     where u.id = auth.uid()
       and u.encrypted_password = extensions.crypt(p_password, u.encrypted_password)
  ) then
    raise exception 'Enter your password again before saving a laboratory price' using errcode = '42501';
  end if;
  if v_code = '' or v_code !~ '^[a-z0-9][a-z0-9-]{1,40}$' then
    raise exception 'Choose a short catalog code' using errcode = '22023';
  end if;
  if v_name = '' then
    raise exception 'The test needs a name' using errcode = '22023';
  end if;
  if p_price_ksh is null or p_price_ksh <= 0 or p_price_ksh % 50 <> 0 then
    raise exception 'The price must be a positive multiple of 50 shillings' using errcode = '22023';
  end if;

  perform public.lab_arm_write();
  if p_id is null then
    insert into public.lab_tests (code, name, caution_note, unit, reference_range, price_ksh, active)
    values (
      v_code,
      v_name,
      nullif(trim(coalesce(p_caution, '')), ''),
      nullif(trim(coalesce(p_unit, '')), ''),
      nullif(trim(coalesce(p_reference_range, '')), ''),
      p_price_ksh,
      coalesce(p_active, true)
    )
    returning id into v_id;
  else
    update public.lab_tests
       set code = v_code,
           name = v_name,
           caution_note = nullif(trim(coalesce(p_caution, '')), ''),
           unit = nullif(trim(coalesce(p_unit, '')), ''),
           reference_range = nullif(trim(coalesce(p_reference_range, '')), ''),
           price_ksh = p_price_ksh,
           active = coalesce(p_active, active),
           updated_at = now()
     where id = p_id
     returning id into v_id;
    if v_id is null then
      raise exception 'That laboratory test was not found' using errcode = 'P0002';
    end if;
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.price_changed', 'lab_tests', v_id, 'Laboratory catalog updated. The password is not stored.');

  return jsonb_build_object('id', v_id, 'priceKsh', p_price_ksh, 'active', coalesce(p_active, true));
end;
$$;

create or replace function public.doctor_tickets_for_patient(p_patient_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.current_role() is distinct from 'doctor'::public.app_role then
    raise exception 'Only a doctor can order laboratory tests' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'ticketId', t.id,
      'publicCode', t.public_code,
      'status', t.status,
      'departmentName', coalesce(tar.department_name, tar.name)
    ) order by t.issued_at desc)
    from public.visit_tickets t
    join public.visit_tariffs tar on tar.id = t.tariff_id
    where t.patient_id = p_patient_id
      and t.status not in ('cancelled', 'no_show')
  ), '[]'::jsonb);
end;
$$;

create or replace function public.begin_lab_payment(p_order_id uuid, p_channel text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_order public.lab_orders%rowtype;
  v_ticket public.visit_tickets%rowtype;
  v_channel text := lower(trim(coalesce(p_channel, '')));
  v_role public.app_role;
  v_phone text;
  v_secret text;
  v_payment uuid;
  v_patient uuid;
begin
  if v_channel = 'cash' or v_channel not in ('doctor_prompt', 'patient_portal', 'reception', 'paybill') then
    raise exception 'That payment channel is not available. The hospital does not take cash for laboratory tests.'
      using errcode = '22023';
  end if;
  v_role := public.current_role();
  select * into v_order from public.lab_orders where id = p_order_id for update;
  if v_order.id is null then
    raise exception 'That laboratory order was not found' using errcode = 'P0002';
  end if;
  if v_order.status is distinct from 'awaiting_payment' then
    raise exception 'This laboratory order is already paid' using errcode = '22023';
  end if;

  if v_channel = 'doctor_prompt' and v_role is distinct from 'doctor'::public.app_role then
    raise exception 'Only a doctor can send the laboratory payment prompt' using errcode = '42501';
  elsif v_channel = 'patient_portal' then
    if v_role is distinct from 'patient'::public.app_role then
      raise exception 'Sign in to the patient portal to pay this laboratory order' using errcode = '42501';
    end if;
    select id into v_patient from public.patients where profile_id = auth.uid();
    if v_patient is distinct from v_order.patient_id then
      raise exception 'This laboratory order belongs to another patient' using errcode = '42501';
    end if;
  elsif v_channel = 'reception' and v_role not in ('staff'::public.app_role, 'admin'::public.app_role) then
    raise exception 'Only reception can record a laboratory payment for a patient' using errcode = '42501';
  elsif v_channel = 'paybill' and v_role is null then
    raise exception 'Sign in to open the Paybill instructions' using errcode = '42501';
  elsif v_channel = 'paybill' and v_role = 'patient'::public.app_role then
    select id into v_patient from public.patients where profile_id = auth.uid();
    if v_patient is distinct from v_order.patient_id then
      raise exception 'This laboratory order belongs to another patient' using errcode = '42501';
    end if;
  elsif v_channel = 'paybill' and v_role not in ('patient'::public.app_role, 'staff'::public.app_role, 'admin'::public.app_role, 'doctor'::public.app_role) then
    raise exception 'Sign in to open the Paybill instructions' using errcode = '42501';
  end if;

  select * into v_ticket from public.visit_tickets where id = v_order.ticket_id;
  select phone into v_phone from public.patients where id = v_order.patient_id;

  perform public.lab_arm_write();
  update public.lab_payments
     set status = 'cancelled'
   where order_id = v_order.id
     and status = 'pending';

  v_secret := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.lab_payments (
    order_id, amount_ksh, provider, channel, status, client_secret_hash, checkout_by,
    paybill_number, account_reference
  ) values (
    v_order.id,
    v_order.amount_ksh,
    'test',
    v_channel,
    'pending',
    extensions.digest(v_secret, 'sha256'),
    auth.uid(),
    public.hospital_paybill_number(),
    v_ticket.public_code
  )
  returning id into v_payment;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (
    auth.uid(),
    'lab.payment_started',
    'lab_payments',
    v_payment,
    'Laboratory payment started on channel ' || v_channel || '. No visit ticket was created.'
  );

  return jsonb_build_object(
    'paymentId', v_payment,
    'clientSecret', v_secret,
    'amountKsh', v_order.amount_ksh,
    'channel', v_channel,
    'phone', v_phone,
    'paybill', public.hospital_paybill_number(),
    'accountReference', v_ticket.public_code,
    'orderId', v_order.id,
    'ticketCode', v_ticket.public_code
  );
end;
$$;

create or replace function public.create_lab_order(
  p_ticket_id uuid,
  p_test_ids uuid[],
  p_priority text default 'routine',
  p_clinical_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.visit_tickets%rowtype;
  v_ids uuid[];
  v_priority text := lower(trim(coalesce(p_priority, 'routine')));
  v_amount integer;
  v_dept text;
  v_order uuid;
  v_doctor uuid;
  v_payment jsonb;
  v_before integer;
  v_after integer;
begin
  if public.current_role() is distinct from 'doctor'::public.app_role then
    raise exception 'Only a doctor can order laboratory tests' using errcode = '42501';
  end if;
  v_doctor := public.current_doctor_id();
  if v_doctor is null then
    raise exception 'Only a doctor can order laboratory tests' using errcode = '42501';
  end if;
  if v_priority = 'stat' then
    v_priority := 'urgent';
  end if;
  if v_priority not in ('routine', 'urgent') then
    raise exception 'Choose routine or urgent' using errcode = '22023';
  end if;
  if p_test_ids is null or cardinality(p_test_ids) = 0 then
    raise exception 'Choose at least one laboratory test' using errcode = '22023';
  end if;

  select array(select distinct unnest(p_test_ids)) into v_ids;
  if exists (
    select 1
      from unnest(v_ids) as tid
      left join public.lab_tests t on t.id = tid and t.active
     where t.id is null
  ) then
    raise exception 'Choose an active test from the hospital catalog' using errcode = '22023';
  end if;

  select * into v_ticket from public.visit_tickets where id = p_ticket_id;
  if v_ticket.id is null then
    raise exception 'That visit ticket was not found' using errcode = 'P0002';
  end if;
  if v_ticket.status in ('cancelled', 'no_show') then
    raise exception 'Laboratory tests can only be added to an open visit ticket' using errcode = '22023';
  end if;

  select count(*) into v_before from public.visit_tickets;
  select coalesce(q.department_code, tar.department_code, 'general-consultation')
    into v_dept
    from public.visit_tariffs tar
    left join public.queue_entries q on q.ticket_id = v_ticket.id
   where tar.id = v_ticket.tariff_id;

  select coalesce(sum(price_ksh), 0) into v_amount
    from public.lab_tests
   where id = any (v_ids);

  perform public.lab_arm_write();
  insert into public.lab_orders (
    ticket_id, patient_id, ordering_doctor_id, department_code, priority, clinical_note, status, amount_ksh
  ) values (
    v_ticket.id,
    v_ticket.patient_id,
    v_doctor,
    coalesce(v_dept, 'general-consultation'),
    v_priority,
    nullif(trim(coalesce(p_clinical_note, '')), ''),
    'awaiting_payment',
    v_amount
  )
  returning id into v_order;

  insert into public.lab_order_items (order_id, test_id, price_ksh)
  select v_order, t.id, t.price_ksh
    from public.lab_tests t
   where t.id = any (v_ids);

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.order_created', 'lab_orders', v_order, 'Laboratory order created on the existing visit ticket.');

  v_payment := public.begin_lab_payment(v_order, 'doctor_prompt');
  select count(*) into v_after from public.visit_tickets;
  if v_after is distinct from v_before then
    raise exception 'A laboratory order must not create a visit ticket' using errcode = '55000';
  end if;

  return v_payment || jsonb_build_object('orderId', v_order, 'priority', v_priority, 'amountKsh', v_amount);
end;
$$;

-- ---------------------------------------------------------------------------
-- Settlement. Service role only. Never inserts a visit ticket.
-- ---------------------------------------------------------------------------

create or replace function public.settle_lab_payment(
  p_payment_id uuid,
  p_client_secret text,
  p_provider_reference text
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_payment public.lab_payments%rowtype;
  v_code text;
  v_before integer;
  v_after integer;
begin
  if coalesce(trim(p_client_secret), '') = '' or coalesce(trim(p_provider_reference), '') = '' then
    raise exception 'Payment could not be confirmed' using errcode = '42501';
  end if;
  if auth.role() is distinct from 'service_role' then
    raise exception 'Payment could not be confirmed' using errcode = '42501';
  end if;

  perform public.lab_arm_write();
  select * into v_payment from public.lab_payments where id = p_payment_id for update;
  if v_payment.id is null
     or v_payment.client_secret_hash is distinct from extensions.digest(p_client_secret, 'sha256') then
    raise exception 'Payment could not be confirmed' using errcode = '42501';
  end if;
  if v_payment.provider is distinct from 'test'::public.payment_provider then
    raise exception 'M-Pesa settles only after Safaricom confirms the callback' using errcode = '42501';
  end if;

  select public_code into v_code from public.visit_tickets t
    join public.lab_orders o on o.ticket_id = t.id
   where o.id = v_payment.order_id;

  if v_payment.status = 'succeeded' then
    return jsonb_build_object(
      'orderId', v_payment.order_id,
      'status', 'paid',
      'amountKsh', v_payment.amount_ksh,
      'ticketCode', v_code,
      'alreadyPaid', true
    );
  end if;
  if v_payment.status is distinct from 'pending' then
    raise exception 'Payment could not be confirmed' using errcode = '42501';
  end if;

  select count(*) into v_before from public.visit_tickets;
  update public.lab_payments
     set status = 'succeeded',
         provider_reference = p_provider_reference,
         settled_at = now()
   where id = v_payment.id;
  perform public.lab_mark_order_paid(v_payment.order_id, v_payment.checkout_by);
  select count(*) into v_after from public.visit_tickets;
  if v_after is distinct from v_before then
    raise exception 'A laboratory payment must not create a visit ticket' using errcode = '55000';
  end if;

  return jsonb_build_object(
    'orderId', v_payment.order_id,
    'status', 'paid',
    'amountKsh', v_payment.amount_ksh,
    'ticketCode', v_code,
    'alreadyPaid', false
  );
end;
$$;

create or replace function public.prepare_lab_mpesa(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_payment public.lab_payments%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Payment could not be started' using errcode = '42501';
  end if;
  perform public.lab_arm_write();
  select * into v_payment from public.lab_payments where id = p_payment_id for update;
  if v_payment.id is null or v_payment.status is distinct from 'pending' then
    raise exception 'Payment could not be started' using errcode = '42501';
  end if;
  update public.lab_payments
     set provider = 'mpesa',
         client_secret_hash = extensions.digest(encode(extensions.gen_random_bytes(32), 'hex'), 'sha256')
   where id = v_payment.id;
  return jsonb_build_object('paymentId', v_payment.id, 'amountKsh', v_payment.amount_ksh, 'accountReference', v_payment.account_reference);
end;
$$;

create or replace function public.note_lab_stk(p_payment_id uuid, p_checkout_request_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Payment could not be started' using errcode = '42501';
  end if;
  if coalesce(trim(p_checkout_request_id), '') = '' then
    raise exception 'Payment could not be started' using errcode = '22023';
  end if;
  perform public.lab_arm_write();
  update public.lab_payments
     set provider_reference = trim(p_checkout_request_id)
   where id = p_payment_id
     and provider = 'mpesa'
     and status = 'pending';
end;
$$;

create or replace function public.settle_lab_stk_callback(
  p_checkout_request_id text,
  p_result_code integer,
  p_receipt text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.lab_payments%rowtype;
  v_before integer;
  v_after integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Payment could not be confirmed' using errcode = '42501';
  end if;
  perform public.lab_arm_write();
  select * into v_payment
    from public.lab_payments
   where provider_reference = trim(p_checkout_request_id)
     and provider = 'mpesa'
   for update;
  if v_payment.id is null then
    raise exception 'Payment could not be confirmed' using errcode = '42501';
  end if;
  if v_payment.status = 'succeeded' then
    return jsonb_build_object('orderId', v_payment.order_id, 'status', 'paid');
  end if;
  if p_result_code is distinct from 0 then
    update public.lab_payments
       set status = 'failed',
           failure_reason = 'STK was not completed'
     where id = v_payment.id;
    return jsonb_build_object('orderId', v_payment.order_id, 'status', 'failed');
  end if;
  select count(*) into v_before from public.visit_tickets;
  update public.lab_payments
     set status = 'succeeded',
         provider_reference = coalesce(nullif(trim(p_receipt), ''), provider_reference),
         settled_at = now()
   where id = v_payment.id;
  perform public.lab_mark_order_paid(v_payment.order_id, v_payment.checkout_by);
  select count(*) into v_after from public.visit_tickets;
  if v_after is distinct from v_before then
    raise exception 'A laboratory payment must not create a visit ticket' using errcode = '55000';
  end if;
  return jsonb_build_object('orderId', v_payment.order_id, 'status', 'paid');
end;
$$;

create or replace function public.settle_lab_paybill(
  p_order_id uuid,
  p_actor uuid,
  p_provider_reference text,
  p_account_reference text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
  v_actor public.profiles%rowtype;
  v_code text;
  v_payment uuid;
  v_before integer;
  v_after integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Paybill payment could not be confirmed' using errcode = '42501';
  end if;
  select * into v_actor from public.profiles where id = p_actor;
  if v_actor.id is null or v_actor.role not in ('patient', 'staff', 'admin', 'doctor') then
    raise exception 'Paybill payment could not be confirmed' using errcode = '42501';
  end if;
  select * into v_order from public.lab_orders where id = p_order_id for update;
  if v_order.id is null or v_order.status is distinct from 'awaiting_payment' then
    raise exception 'Paybill payment could not be confirmed' using errcode = '22023';
  end if;
  if v_actor.role = 'patient' and not exists (
    select 1 from public.patients p where p.id = v_order.patient_id and p.profile_id = v_actor.id
  ) then
    raise exception 'Paybill payment could not be confirmed' using errcode = '42501';
  end if;
  select public_code into v_code from public.visit_tickets where id = v_order.ticket_id;
  if coalesce(trim(p_account_reference), '') is distinct from v_code then
    raise exception 'The account reference must be the visit ticket' using errcode = '22023';
  end if;

  perform public.lab_arm_write();
  update public.lab_payments
     set status = 'cancelled'
   where order_id = v_order.id
     and status = 'pending'
     and channel is distinct from 'paybill';

  select id into v_payment
    from public.lab_payments
   where order_id = v_order.id
     and channel = 'paybill'
     and status = 'pending'
   order by created_at desc
   limit 1
   for update;

  if v_payment is null then
    insert into public.lab_payments (
      order_id, amount_ksh, provider, channel, status, checkout_by, paybill_number, account_reference
    ) values (
      v_order.id, v_order.amount_ksh, 'test', 'paybill', 'pending', p_actor,
      public.hospital_paybill_number(), v_code
    )
    returning id into v_payment;
  end if;

  select count(*) into v_before from public.visit_tickets;
  update public.lab_payments
     set status = 'succeeded',
         provider_reference = coalesce(nullif(trim(p_provider_reference), ''), 'PAYBILL'),
         settled_at = now(),
         checkout_by = p_actor
   where id = v_payment;
  perform public.lab_mark_order_paid(v_order.id, p_actor);
  select count(*) into v_after from public.visit_tickets;
  if v_after is distinct from v_before then
    raise exception 'A laboratory payment must not create a visit ticket' using errcode = '55000';
  end if;

  return jsonb_build_object(
    'orderId', v_order.id,
    'status', 'paid',
    'amountKsh', v_order.amount_ksh,
    'ticketCode', v_code,
    'paybill', public.hospital_paybill_number()
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Laboratory worklist
-- ---------------------------------------------------------------------------

create or replace function public.lab_incoming_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.current_role() is distinct from 'lab'::public.app_role then
    raise exception 'Only laboratory staff can open the laboratory queue' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'level', coalesce(public.current_lab_level(), 'technician'),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'ticketCode', t.public_code,
        'patientName', p.full_name,
        'dob', p.dob,
        'priority', o.priority,
        'status', o.status,
        'orderingDoctor', d.name,
        'sampleAccession', o.sample_accession,
        'identityConfirmed', o.identity_confirmed_at is not null,
        'rejectionReason', o.rejection_reason,
        'seniorNote', o.senior_note,
        'amountKsh', o.amount_ksh,
        'items', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', i.id,
            'testId', i.test_id,
            'name', lt.name,
            'unit', lt.unit,
            'referenceRange', lt.reference_range,
            'caution', lt.caution_note,
            'result', (
              select jsonb_build_object(
                'value', r.value_text,
                'unit', r.unit,
                'referenceRange', r.reference_range,
                'flag', r.flag,
                'version', r.version
              )
              from public.lab_results r
              where r.order_item_id = i.id
              order by r.version desc
              limit 1
            )
          ) order by lt.sort_order), '[]'::jsonb)
          from public.lab_order_items i
          join public.lab_tests lt on lt.id = i.test_id
          where i.order_id = o.id
        )
      ) order by case o.priority when 'urgent' then 0 else 1 end, o.created_at)
      from public.lab_orders o
      join public.visit_tickets t on t.id = o.ticket_id
      join public.patients p on p.id = o.patient_id
      join public.doctors d on d.id = o.ordering_doctor_id
      where o.status in (
        'paid', 'sample_collected', 'sample_rejected', 'in_progress',
        'correction_requested', 'pending_senior_approval'
      )
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.lab_call_patient(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
  v_code text;
  v_name text;
  v_announce text;
begin
  if public.current_role() is distinct from 'lab'::public.app_role then
    raise exception 'Only laboratory staff can call a patient' using errcode = '42501';
  end if;
  select * into v_order from public.lab_orders where id = p_order_id;
  if v_order.id is null or v_order.status = 'awaiting_payment' then
    raise exception 'That order is not in the laboratory queue' using errcode = '42501';
  end if;
  select t.public_code, p.full_name into v_code, v_name
    from public.visit_tickets t
    join public.patients p on p.id = t.patient_id
   where t.id = v_order.ticket_id;
  v_announce := 'Laboratory. Ticket ' || v_code || '. ' || coalesce(v_name, 'Patient') || '.';

  perform set_config('gura.settle_payment', 'on', true);
  insert into public.ticket_events (ticket_id, event_type, actor_id, detail)
  values (v_order.ticket_id, 'lab_called', auth.uid(), v_announce);
  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.patient_called', 'lab_orders', v_order.id, 'Laboratory called a ticket. Clinical details omitted.');

  return jsonb_build_object('orderId', v_order.id, 'ticketCode', v_code, 'announcement', v_announce);
end;
$$;

create or replace function public.lab_confirm_identity(p_order_id uuid, p_match text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
  v_name text;
  v_dob date;
  v_match text := lower(trim(coalesce(p_match, '')));
begin
  if public.current_role() is distinct from 'lab'::public.app_role then
    raise exception 'Only laboratory staff can confirm identity' using errcode = '42501';
  end if;
  select * into v_order from public.lab_orders where id = p_order_id for update;
  if v_order.id is null or v_order.status not in ('paid', 'sample_rejected') then
    raise exception 'Confirm identity when the order is paid or a new sample is needed' using errcode = '22023';
  end if;
  select full_name, dob into v_name, v_dob from public.patients where id = v_order.patient_id;
  if v_match = ''
     or (v_match is distinct from lower(trim(v_name))
         and v_match is distinct from to_char(v_dob, 'YYYY-MM-DD')) then
    raise exception 'The name or date of birth does not match this ticket' using errcode = '22023';
  end if;
  perform public.lab_arm_write();
  update public.lab_orders
     set identity_confirmed_at = now(),
         updated_at = now()
   where id = v_order.id;
  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.identity_confirmed', 'lab_orders', v_order.id, 'Laboratory confirmed ticket identity. The match text is not stored.');
  return jsonb_build_object('orderId', v_order.id, 'identityConfirmed', true);
end;
$$;

create or replace function public.lab_collect_sample(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
  v_accession text;
begin
  if public.current_role() is distinct from 'lab'::public.app_role then
    raise exception 'Only laboratory staff can collect a sample' using errcode = '42501';
  end if;
  select * into v_order from public.lab_orders where id = p_order_id for update;
  if v_order.id is null or v_order.status not in ('paid', 'sample_rejected') then
    raise exception 'A sample can be collected after payment or a rejection' using errcode = '22023';
  end if;
  if v_order.identity_confirmed_at is null then
    raise exception 'Confirm the ticket and the patient name or date of birth first' using errcode = '22023';
  end if;
  v_accession := 'LAB-' || to_char(now() at time zone 'Africa/Nairobi', 'YYYYMMDD') || '-' || lpad(nextval('public.lab_accession_seq')::text, 4, '0');
  perform public.lab_arm_write();
  update public.lab_orders
     set status = 'sample_collected',
         sample_accession = v_accession,
         sample_collected_at = now(),
         sample_collected_by = auth.uid(),
         rejection_reason = null,
         updated_at = now()
   where id = v_order.id;
  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.sample_collected', 'lab_orders', v_order.id, 'Sample accession ' || v_accession || ' issued.');
  return jsonb_build_object('orderId', v_order.id, 'accession', v_accession, 'status', 'sample_collected');
end;
$$;

create or replace function public.lab_reject_sample(p_order_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  if public.current_role() is distinct from 'lab'::public.app_role then
    raise exception 'Only laboratory staff can reject a sample' using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'Give a short reason for the redraw' using errcode = '22023';
  end if;
  select * into v_order from public.lab_orders where id = p_order_id for update;
  if v_order.id is null or v_order.status not in ('sample_collected', 'in_progress', 'correction_requested') then
    raise exception 'There is no sample to reject on this order' using errcode = '22023';
  end if;
  perform public.lab_arm_write();
  update public.lab_orders
     set status = 'sample_rejected',
         rejection_reason = left(v_reason, 400),
         identity_confirmed_at = null,
         updated_at = now()
   where id = v_order.id;
  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.sample_rejected', 'lab_orders', v_order.id, 'Sample rejected for redraw.');
  return jsonb_build_object('orderId', v_order.id, 'status', 'sample_rejected');
end;
$$;

create or replace function public.lab_enter_result(
  p_order_item_id uuid,
  p_value text,
  p_unit text,
  p_reference_range text,
  p_flag text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.lab_order_items%rowtype;
  v_order public.lab_orders%rowtype;
  v_level text;
  v_flag text := lower(trim(coalesce(p_flag, '')));
  v_value text := trim(coalesce(p_value, ''));
  v_version integer;
  v_id uuid;
begin
  if public.current_role() is distinct from 'lab'::public.app_role then
    raise exception 'Only laboratory staff can enter results' using errcode = '42501';
  end if;
  if v_value = '' then
    raise exception 'Enter the result value' using errcode = '22023';
  end if;
  if v_flag not in ('normal', 'low', 'high', 'critical') then
    raise exception 'Choose a normal, low, high, or critical flag' using errcode = '22023';
  end if;
  select * into v_item from public.lab_order_items where id = p_order_item_id;
  if v_item.id is null then
    raise exception 'That test is not on the order' using errcode = 'P0002';
  end if;
  select * into v_order from public.lab_orders where id = v_item.order_id for update;
  v_level := coalesce(public.current_lab_level(), 'technician');
  if v_level = 'senior' then
    if v_order.status not in ('sample_collected', 'in_progress', 'correction_requested', 'pending_senior_approval') then
      raise exception 'Results can be entered after the sample is collected' using errcode = '22023';
    end if;
  elsif v_order.status not in ('sample_collected', 'in_progress', 'correction_requested') then
    raise exception 'Results are with the senior scientist, or the sample is not collected yet' using errcode = '22023';
  end if;

  select coalesce(max(version), 0) + 1 into v_version
    from public.lab_results
   where order_item_id = v_item.id;

  perform public.lab_arm_write();
  insert into public.lab_results (
    order_id, order_item_id, version, value_text, unit, reference_range, flag, entered_by
  ) values (
    v_order.id,
    v_item.id,
    v_version,
    left(v_value, 500),
    nullif(trim(coalesce(p_unit, '')), ''),
    nullif(trim(coalesce(p_reference_range, '')), ''),
    v_flag,
    auth.uid()
  )
  returning id into v_id;

  update public.lab_orders
     set status = case
           when status = 'sample_collected' then 'in_progress'
           else status
         end,
         updated_at = now()
   where id = v_order.id;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (
    auth.uid(),
    'lab.result_version',
    'lab_results',
    v_id,
    'Result version ' || v_version::text || ' recorded. The value is not copied into the audit log.'
  );

  return jsonb_build_object('id', v_id, 'version', v_version, 'flag', v_flag);
end;
$$;

create or replace function public.lab_forward_to_doctor(p_order_id uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
begin
  perform public.lab_arm_write();
  select * into v_order from public.lab_orders where id = p_order_id for update;
  update public.lab_orders
     set status = 'released_to_doctor',
         released_to_doctor_at = now(),
         senior_reviewed_by = auth.uid(),
         senior_reviewed_at = now(),
         updated_at = now()
   where id = v_order.id;
  perform public.lab_open_critical_alerts(v_order.id);
  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), p_action, 'lab_orders', v_order.id, 'Laboratory results forwarded to the doctor. Values omitted.');
end;
$$;

revoke all on function public.lab_forward_to_doctor(uuid, text) from public, anon, authenticated, service_role;

create or replace function public.lab_submit_results(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
  v_level text;
  v_missing integer;
begin
  if public.current_role() is distinct from 'lab'::public.app_role then
    raise exception 'Only laboratory staff can submit results' using errcode = '42501';
  end if;
  select * into v_order from public.lab_orders where id = p_order_id for update;
  if v_order.id is null or v_order.status not in ('sample_collected', 'in_progress', 'correction_requested', 'pending_senior_approval') then
    raise exception 'This order is not ready to submit' using errcode = '22023';
  end if;
  select count(*) into v_missing
    from public.lab_order_items i
   where i.order_id = v_order.id
     and not exists (select 1 from public.lab_results r where r.order_item_id = i.id);
  if v_missing > 0 then
    raise exception 'Enter a result for every test before submitting' using errcode = '22023';
  end if;

  v_level := coalesce(public.current_lab_level(), 'technician');
  if v_level = 'senior' then
    perform public.lab_forward_to_doctor(v_order.id, 'lab.senior_forwarded');
    return jsonb_build_object('orderId', v_order.id, 'status', 'released_to_doctor');
  end if;

  perform public.lab_arm_write();
  update public.lab_orders
     set status = 'pending_senior_approval',
         submitted_at = now(),
         submitted_by = auth.uid(),
         updated_at = now()
   where id = v_order.id;
  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.submitted', 'lab_orders', v_order.id, 'Results submitted for senior approval. Values omitted.');
  return jsonb_build_object('orderId', v_order.id, 'status', 'pending_senior_approval');
end;
$$;

create or replace function public.lab_senior_review(p_order_id uuid, p_decision text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
  v_decision text := lower(trim(coalesce(p_decision, '')));
begin
  if public.current_role() is distinct from 'lab'::public.app_role
     or public.current_lab_level() is distinct from 'senior' then
    raise exception 'Only a senior laboratory scientist can verify results' using errcode = '42501';
  end if;
  if v_decision not in ('approve', 'return') then
    raise exception 'Approve the results or send them back' using errcode = '22023';
  end if;
  select * into v_order from public.lab_orders where id = p_order_id for update;
  if v_order.id is null or v_order.status is distinct from 'pending_senior_approval' then
    raise exception 'This order is not waiting for senior approval' using errcode = '22023';
  end if;

  if v_decision = 'return' then
    if char_length(trim(coalesce(p_note, ''))) < 3 then
      raise exception 'Tell the technician what to correct' using errcode = '22023';
    end if;
    perform public.lab_arm_write();
    update public.lab_orders
       set status = 'correction_requested',
           senior_note = left(trim(p_note), 400),
           senior_reviewed_by = auth.uid(),
           senior_reviewed_at = now(),
           updated_at = now()
     where id = v_order.id;
    insert into public.audit_log (actor_id, action, target_table, target_id, detail)
    values (auth.uid(), 'lab.senior_returned', 'lab_orders', v_order.id, 'Senior scientist returned results for correction. The note is not copied here.');
    return jsonb_build_object('orderId', v_order.id, 'status', 'correction_requested');
  end if;

  perform public.lab_forward_to_doctor(v_order.id, 'lab.senior_approved');
  return jsonb_build_object('orderId', v_order.id, 'status', 'released_to_doctor');
end;
$$;

-- ---------------------------------------------------------------------------
-- Doctor review, critical alerts, return to queue, release
-- ---------------------------------------------------------------------------

create or replace function public.doctor_lab_inbox()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.current_role() is distinct from 'doctor'::public.app_role then
    raise exception 'Only a doctor can review laboratory results' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id,
      'ticketId', o.ticket_id,
      'ticketCode', t.public_code,
      'patientId', o.patient_id,
      'patientName', p.full_name,
      'dob', p.dob,
      'priority', o.priority,
      'status', o.status,
      'clinicalNote', o.clinical_note,
      'orderingDoctorId', o.ordering_doctor_id,
      'orderingDoctorName', d.name,
      'mine', o.ordering_doctor_id = public.current_doctor_id(),
      'critical', exists (
        select 1 from public.lab_critical_alerts a
         where a.order_id = o.id and a.acknowledged_at is null
      ),
      'items', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', lt.name,
          'value', r.value_text,
          'unit', r.unit,
          'referenceRange', r.reference_range,
          'flag', r.flag,
          'version', r.version
        ) order by lt.sort_order), '[]'::jsonb)
        from public.lab_order_items i
        join public.lab_tests lt on lt.id = i.test_id
        left join lateral (
          select * from public.lab_results r
           where r.order_item_id = i.id
           order by r.version desc
           limit 1
        ) r on true
        where i.order_id = o.id
      )
    ) order by o.released_to_doctor_at)
    from public.lab_orders o
    join public.visit_tickets t on t.id = o.ticket_id
    join public.patients p on p.id = o.patient_id
    join public.doctors d on d.id = o.ordering_doctor_id
    where o.status = 'released_to_doctor'
      and public.lab_doctor_can_review(o.id)
  ), '[]'::jsonb);
end;
$$;

create or replace function public.doctor_critical_alerts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.current_role() is distinct from 'doctor'::public.app_role then
    raise exception 'Only a doctor can view critical laboratory alerts' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id,
      'orderId', a.order_id,
      'ticketCode', t.public_code,
      'patientName', p.full_name,
      'createdAt', a.created_at,
      'acknowledgedAt', a.acknowledged_at
    ) order by a.created_at)
    from public.lab_critical_alerts a
    join public.lab_orders o on o.id = a.order_id
    join public.visit_tickets t on t.id = o.ticket_id
    join public.patients p on p.id = a.patient_id
    where a.acknowledged_at is null
      and public.lab_doctor_can_review(a.order_id)
  ), '[]'::jsonb);
end;
$$;

create or replace function public.doctor_claim_lab_review(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid;
begin
  if not public.lab_doctor_can_review(p_order_id) then
    raise exception 'This result is for the ordering doctor' using errcode = '42501';
  end if;
  v_me := public.current_doctor_id();
  perform public.lab_arm_write();
  update public.lab_orders
     set covering_doctor_id = v_me,
         updated_at = now()
   where id = p_order_id
     and ordering_doctor_id is distinct from v_me
     and status = 'released_to_doctor';
  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.review_claimed', 'lab_orders', p_order_id, 'On-shift doctor claimed a laboratory review.');
  return jsonb_build_object('orderId', p_order_id, 'doctorId', v_me);
end;
$$;

create or replace function public.doctor_acknowledge_critical(p_alert_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alert public.lab_critical_alerts%rowtype;
  v_me uuid;
begin
  v_me := public.current_doctor_id();
  select * into v_alert from public.lab_critical_alerts where id = p_alert_id;
  if v_alert.id is null or not public.lab_doctor_can_review(v_alert.order_id) then
    raise exception 'This alert is for the responsible doctor' using errcode = '42501';
  end if;
  perform public.lab_arm_write();
  update public.lab_critical_alerts
     set acknowledged_by = v_me,
         acknowledged_at = coalesce(acknowledged_at, now())
   where id = v_alert.id;
  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.critical_acknowledged', 'lab_critical_alerts', v_alert.id, 'Doctor acknowledged a critical laboratory alert. The value is omitted.');
  return jsonb_build_object('id', v_alert.id, 'acknowledged', true);
end;
$$;

create or replace function public.doctor_release_lab_results(p_order_id uuid, p_conclusion text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
  v_phone text;
  v_code text;
  v_conclusion text := trim(coalesce(p_conclusion, ''));
  v_me uuid;
begin
  if not public.lab_doctor_can_review(p_order_id) then
    raise exception 'Only the responsible doctor can release these results' using errcode = '42501';
  end if;
  if char_length(v_conclusion) < 3 then
    raise exception 'Write a short note the patient can understand' using errcode = '22023';
  end if;
  select * into v_order from public.lab_orders where id = p_order_id for update;
  if v_order.status is distinct from 'released_to_doctor' then
    raise exception 'These results are not ready to release' using errcode = '22023';
  end if;
  v_me := public.current_doctor_id();
  select p.phone, t.public_code into v_phone, v_code
    from public.patients p
    join public.visit_tickets t on t.id = v_order.ticket_id
   where p.id = v_order.patient_id;

  perform public.lab_arm_write();
  update public.lab_orders
     set status = 'released_to_patient',
         approved_by_doctor = true,
         doctor_conclusion = left(v_conclusion, 2000),
         released_to_patient_at = now(),
         reviewed_by_doctor_id = v_me,
         updated_at = now()
   where id = v_order.id;

  if v_phone is not null and not exists (
    select 1 from public.ticket_sms_jobs j
     where j.lab_order_id = v_order.id
       and j.kind = 'results_ready'
  ) then
    insert into public.ticket_sms_jobs (ticket_id, phone, body, kind, lab_order_id)
    values (
      v_order.ticket_id,
      v_phone,
      'Gura Hospital: Your laboratory results for ticket ' || v_code || ' are ready. Open /patient/results to read them.',
      'results_ready',
      v_order.id
    );
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.doctor_released', 'lab_orders', v_order.id, 'Doctor released laboratory results to the patient. The note is not copied here.');

  return jsonb_build_object('orderId', v_order.id, 'status', 'released_to_patient', 'ticketCode', v_code);
end;
$$;

create or replace function public.doctor_approve_lab_call(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.lab_orders%rowtype;
  v_ticket public.visit_tickets%rowtype;
  v_third timestamptz;
  v_fourth timestamptz;
  v_sort timestamptz;
  v_ahead integer;
  v_from text;
begin
  if not public.lab_doctor_can_review(p_order_id) then
    raise exception 'Only the responsible doctor can call this patient back' using errcode = '42501';
  end if;
  select * into v_order from public.lab_orders where id = p_order_id;
  if v_order.status not in ('released_to_doctor', 'released_to_patient') then
    raise exception 'Call the patient back once the laboratory has forwarded the results' using errcode = '22023';
  end if;
  select * into v_ticket from public.visit_tickets where id = v_order.ticket_id for update;
  if v_ticket.status in ('cancelled', 'no_show') then
    raise exception 'This visit ticket is closed' using errcode = '22023';
  end if;

  perform 1
    from public.queue_entries
   where department_code = v_order.department_code
     and status = 'waiting'
     and ticket_id is distinct from v_ticket.id
   for update;

  select q.queue_sort into v_third
    from public.queue_entries q
   where q.department_code = v_order.department_code
     and q.status = 'waiting'
     and q.ticket_id is distinct from v_ticket.id
   order by q.queue_sort, q.created_at
   offset 2
   limit 1;

  if v_third is null then
    v_sort := clock_timestamp();
  else
    select q.queue_sort into v_fourth
      from public.queue_entries q
     where q.department_code = v_order.department_code
       and q.status = 'waiting'
       and q.ticket_id is distinct from v_ticket.id
     order by q.queue_sort, q.created_at
     offset 3
     limit 1;
    if v_fourth is null or v_fourth <= v_third then
      v_sort := v_third + interval '1 millisecond';
    else
      v_sort := v_third + ((v_fourth - v_third) / 2);
    end if;
  end if;

  v_from := v_ticket.status;
  perform set_config('gura.settle_payment', 'on', true);
  perform set_config('gura.ticket_transition', 'on', true);
  update public.visit_tickets set status = 'waiting' where id = v_ticket.id;
  update public.queue_entries
     set status = 'waiting',
         queue_sort = v_sort,
         called_at = null
   where ticket_id = v_ticket.id;
  insert into public.ticket_events (ticket_id, event_type, from_status, to_status, actor_id, detail)
  values (v_ticket.id, 'status_changed', v_from, 'waiting', auth.uid(), 'Returned to the doctor queue after laboratory results.');

  select count(*) into v_ahead
    from public.queue_entries q
   where q.department_code = v_order.department_code
     and q.status = 'waiting'
     and q.ticket_id is distinct from v_ticket.id
     and q.queue_sort < v_sort;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'lab.ticket_requeued', 'visit_tickets', v_ticket.id, 'Visit ticket returned to the waiting bay after laboratory results. The ticket number was kept.');

  return jsonb_build_object(
    'ticketId', v_ticket.id,
    'ticketCode', v_ticket.public_code,
    'waitingAhead', v_ahead,
    'position', v_ahead + 1
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Patient and reception reads. Raw values stay hidden until release.
-- ---------------------------------------------------------------------------

create or replace function public.patient_lab_portal()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_patient uuid;
begin
  if public.current_role() is distinct from 'patient'::public.app_role then
    raise exception 'Sign in to the patient portal to see laboratory updates' using errcode = '42501';
  end if;
  select id into v_patient from public.patients where profile_id = auth.uid();
  if v_patient is null then
    raise exception 'This account is not linked to a hospital record' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'paybill', public.hospital_paybill_number(),
    'outstandingKsh', coalesce((
      select sum(amount_ksh) from public.lab_orders
       where patient_id = v_patient and status = 'awaiting_payment'
    ), 0),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'ticketCode', t.public_code,
        'status', o.status,
        'statusLabel', case o.status
          when 'awaiting_payment' then 'Awaiting payment'
          when 'paid' then 'Paid — waiting for lab'
          when 'sample_collected' then 'Sample collected'
          when 'sample_rejected' then 'Sample rejected — redraw needed'
          when 'in_progress' then 'In progress'
          when 'correction_requested' then 'In progress'
          when 'pending_senior_approval' then 'In progress'
          when 'released_to_doctor' then 'Pending doctor review'
          when 'released_to_patient' then 'Released by your doctor'
          else 'In progress'
        end,
        'priority', o.priority,
        'amountKsh', o.amount_ksh,
        'orderedAt', o.created_at,
        'doctorName', d.name,
        'canPay', o.status = 'awaiting_payment',
        'accountReference', t.public_code,
        'released', o.approved_by_doctor and o.status = 'released_to_patient',
        'conclusion', case
          when o.approved_by_doctor and o.status = 'released_to_patient' then o.doctor_conclusion
          else null
        end,
        'tests', (
          select coalesce(jsonb_agg(lt.name order by lt.sort_order), '[]'::jsonb)
          from public.lab_order_items i
          join public.lab_tests lt on lt.id = i.test_id
          where i.order_id = o.id
        ),
        'results', case
          when o.approved_by_doctor and o.status = 'released_to_patient' then (
            select coalesce(jsonb_agg(jsonb_build_object(
              'name', lt.name,
              'value', r.value_text,
              'unit', r.unit,
              'referenceRange', r.reference_range,
              'flag', r.flag
            ) order by lt.sort_order), '[]'::jsonb)
            from public.lab_order_items i
            join public.lab_tests lt on lt.id = i.test_id
            join lateral (
              select * from public.lab_results r
               where r.order_item_id = i.id
               order by r.version desc
               limit 1
            ) r on true
            where i.order_id = o.id
          )
          else null
        end
      ) order by o.created_at desc)
      from public.lab_orders o
      join public.visit_tickets t on t.id = o.ticket_id
      join public.doctors d on d.id = o.ordering_doctor_id
      where o.patient_id = v_patient
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.staff_lab_orders(p_ticket_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(p_ticket_code, '')));
begin
  if public.current_role() not in ('staff'::public.app_role, 'admin'::public.app_role) then
    raise exception 'Only reception can look up a laboratory balance' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id,
      'ticketCode', t.public_code,
      'patientName', p.full_name,
      'status', o.status,
      'amountKsh', o.amount_ksh,
      'priority', o.priority,
      'tests', (
        select coalesce(jsonb_agg(lt.name order by lt.sort_order), '[]'::jsonb)
        from public.lab_order_items i
        join public.lab_tests lt on lt.id = i.test_id
        where i.order_id = o.id
      ),
      'paybill', public.hospital_paybill_number(),
      'accountReference', t.public_code,
      'canPay', o.status = 'awaiting_payment'
    ) order by o.created_at desc)
    from public.lab_orders o
    join public.visit_tickets t on t.id = o.ticket_id
    join public.patients p on p.id = o.patient_id
    where v_code = '' or t.public_code = v_code
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Row level security. Direct selects are a second line behind the functions.
-- ---------------------------------------------------------------------------

create policy lab_tests_read
  on public.lab_tests for select
  to authenticated
  using (active or public.is_admin());

create policy lab_orders_doctor_read
  on public.lab_orders for select
  to authenticated
  using (
    public.current_role() = 'doctor'::public.app_role
    and public.lab_doctor_can_review(id)
  );

create policy lab_orders_lab_read
  on public.lab_orders for select
  to authenticated
  using (
    public.current_role() = 'lab'::public.app_role
    and status is distinct from 'awaiting_payment'
  );

create policy lab_orders_patient_read
  on public.lab_orders for select
  to authenticated
  using (
    public.current_role() = 'patient'::public.app_role
    and exists (
      select 1 from public.patients p
       where p.id = lab_orders.patient_id
         and p.profile_id = auth.uid()
    )
  );

create policy lab_orders_ops_read
  on public.lab_orders for select
  to authenticated
  using (public.current_role() in ('admin'::public.app_role, 'staff'::public.app_role));

create policy lab_items_follow_order
  on public.lab_order_items for select
  to authenticated
  using (
    exists (
      select 1 from public.lab_orders o
       where o.id = lab_order_items.order_id
    )
  );

create policy lab_results_lab_read
  on public.lab_results for select
  to authenticated
  using (
    public.current_role() = 'lab'::public.app_role
    and exists (
      select 1 from public.lab_orders o
       where o.id = lab_results.order_id
         and o.status is distinct from 'awaiting_payment'
    )
  );

create policy lab_results_doctor_read
  on public.lab_results for select
  to authenticated
  using (
    public.current_role() = 'doctor'::public.app_role
    and exists (
      select 1 from public.lab_orders o
       where o.id = lab_results.order_id
         and o.status in ('released_to_doctor', 'released_to_patient')
         and public.lab_doctor_can_review(o.id)
    )
  );

create policy lab_results_patient_released
  on public.lab_results for select
  to authenticated
  using (
    public.current_role() = 'patient'::public.app_role
    and exists (
      select 1
        from public.lab_orders o
        join public.patients p on p.id = o.patient_id
       where o.id = lab_results.order_id
         and p.profile_id = auth.uid()
         and o.approved_by_doctor is true
         and o.status = 'released_to_patient'
    )
  );

create policy lab_alerts_doctor_read
  on public.lab_critical_alerts for select
  to authenticated
  using (
    public.current_role() = 'doctor'::public.app_role
    and public.lab_doctor_can_review(order_id)
  );

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.hospital_paybill_number() from public;
grant execute on function public.hospital_paybill_number() to anon, authenticated, service_role;

revoke all on function public.current_lab_level() from public;
grant execute on function public.current_lab_level() to authenticated;

revoke all on function public.lab_doctor_can_review(uuid) from public;
grant execute on function public.lab_doctor_can_review(uuid) to authenticated;

revoke all on function public.list_lab_catalog() from public;
grant execute on function public.list_lab_catalog() to authenticated;

revoke all on function public.admin_list_lab_tests() from public;
grant execute on function public.admin_list_lab_tests() to authenticated;

revoke all on function public.admin_save_lab_test(uuid, text, text, integer, boolean, text, text, text, text) from public;
grant execute on function public.admin_save_lab_test(uuid, text, text, integer, boolean, text, text, text, text) to authenticated;

revoke all on function public.doctor_tickets_for_patient(uuid) from public;
grant execute on function public.doctor_tickets_for_patient(uuid) to authenticated;

revoke all on function public.begin_lab_payment(uuid, text) from public;
grant execute on function public.begin_lab_payment(uuid, text) to authenticated;

revoke all on function public.create_lab_order(uuid, uuid[], text, text) from public;
grant execute on function public.create_lab_order(uuid, uuid[], text, text) to authenticated;

revoke all on function public.settle_lab_payment(uuid, text, text) from public, anon, authenticated;
grant execute on function public.settle_lab_payment(uuid, text, text) to service_role;

revoke all on function public.prepare_lab_mpesa(uuid) from public, anon, authenticated;
grant execute on function public.prepare_lab_mpesa(uuid) to service_role;

revoke all on function public.note_lab_stk(uuid, text) from public, anon, authenticated;
grant execute on function public.note_lab_stk(uuid, text) to service_role;

revoke all on function public.settle_lab_stk_callback(text, integer, text) from public, anon, authenticated;
grant execute on function public.settle_lab_stk_callback(text, integer, text) to service_role;

revoke all on function public.settle_lab_paybill(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.settle_lab_paybill(uuid, uuid, text, text) to service_role;

revoke all on function public.lab_incoming_queue() from public;
grant execute on function public.lab_incoming_queue() to authenticated;

revoke all on function public.lab_call_patient(uuid) from public;
grant execute on function public.lab_call_patient(uuid) to authenticated;

revoke all on function public.lab_confirm_identity(uuid, text) from public;
grant execute on function public.lab_confirm_identity(uuid, text) to authenticated;

revoke all on function public.lab_collect_sample(uuid) from public;
grant execute on function public.lab_collect_sample(uuid) to authenticated;

revoke all on function public.lab_reject_sample(uuid, text) from public;
grant execute on function public.lab_reject_sample(uuid, text) to authenticated;

revoke all on function public.lab_enter_result(uuid, text, text, text, text) from public;
grant execute on function public.lab_enter_result(uuid, text, text, text, text) to authenticated;

revoke all on function public.lab_submit_results(uuid) from public;
grant execute on function public.lab_submit_results(uuid) to authenticated;

revoke all on function public.lab_senior_review(uuid, text, text) from public;
grant execute on function public.lab_senior_review(uuid, text, text) to authenticated;

revoke all on function public.doctor_lab_inbox() from public;
grant execute on function public.doctor_lab_inbox() to authenticated;

revoke all on function public.doctor_critical_alerts() from public;
grant execute on function public.doctor_critical_alerts() to authenticated;

revoke all on function public.doctor_claim_lab_review(uuid) from public;
grant execute on function public.doctor_claim_lab_review(uuid) to authenticated;

revoke all on function public.doctor_acknowledge_critical(uuid) from public;
grant execute on function public.doctor_acknowledge_critical(uuid) to authenticated;

revoke all on function public.doctor_release_lab_results(uuid, text) from public;
grant execute on function public.doctor_release_lab_results(uuid, text) to authenticated;

revoke all on function public.doctor_approve_lab_call(uuid) from public;
grant execute on function public.doctor_approve_lab_call(uuid) to authenticated;

revoke all on function public.patient_lab_portal() from public;
grant execute on function public.patient_lab_portal() to authenticated;

revoke all on function public.staff_lab_orders(text) from public;
grant execute on function public.staff_lab_orders(text) to authenticated;
