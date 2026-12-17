-- Walk-in booth, speakable ticket codes, and the paid-ticket queue.
-- Clients cannot insert patients, payments, tickets, queue rows, vitals, or
-- status changes. Security-definer functions do those writes after a booth
-- device check or a doctor/staff role check. The booth never updates an
-- existing patient. Audit rows stay append-only and name the booth device
-- or the staff actor, without national IDs or vital signs.

-- ---------------------------------------------------------------------------
-- Devices, padding verifier, and audit actor
-- ---------------------------------------------------------------------------

create table public.booth_devices (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  location text,
  key_hash bytea not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

comment on table public.booth_devices is
  'Kiosk credentials. Only a hash of the device key is stored.';

insert into public.booth_devices (id, label, location, key_hash, active)
values (
  'b0000000-0000-0000-0000-000000000001',
  'Main outpatient kiosk',
  'Outpatient waiting bay',
  extensions.digest('gura-booth-local-demo', 'sha256'),
  true
);

create table public.booth_lookup_padding (
  id integer primary key check (id = 1),
  national_id_hash text not null
);

insert into public.booth_lookup_padding (id, national_id_hash)
values (1, extensions.crypt('gura-booth-padding', extensions.gen_salt('bf', 12)));

alter table public.audit_log
  add column if not exists booth_device_id uuid references public.booth_devices (id);

comment on column public.audit_log.booth_device_id is
  'Set when a booth kiosk caused the audited write. Staff and doctors use actor_id.';

alter table public.patient_identity_verifications
  alter column updated_by drop not null;

alter table public.patient_identity_verifications
  add column if not exists booth_device_id uuid references public.booth_devices (id);

create table public.patient_guardians (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients (id) on delete cascade,
  relationship text not null,
  phone text not null,
  national_id_hash text,
  booth_device_id uuid references public.booth_devices (id),
  created_at timestamptz not null default now(),
  constraint patient_guardians_relationship_check check (
    relationship in ('child', 'sister', 'brother', 'mother', 'father', 'grandparent', 'friend', 'other')
  )
);

comment on table public.patient_guardians is
  'Guardian contact for a dependent chart. The national ID is a bcrypt hash, never plaintext.';

-- ---------------------------------------------------------------------------
-- Services, payments, tickets
-- ---------------------------------------------------------------------------

alter table public.visit_tariffs
  add column if not exists department_code text,
  add column if not exists department_name text,
  add column if not exists sort_order integer not null default 100;

alter table public.visit_payments
  add column if not exists channel text not null default 'online',
  add column if not exists relationship text not null default 'myself',
  add column if not exists booth_device_id uuid references public.booth_devices (id);

alter table public.visit_payments
  drop constraint if exists visit_payments_channel_check;
alter table public.visit_payments
  add constraint visit_payments_channel_check check (channel in ('online', 'walk_in'));

alter table public.visit_payments
  drop constraint if exists visit_payments_relationship_check;
alter table public.visit_payments
  add constraint visit_payments_relationship_check check (
    relationship in ('myself', 'child', 'sister', 'brother', 'mother', 'father', 'grandparent', 'friend', 'other')
  );

alter table public.visit_tickets
  drop constraint if exists visit_tickets_status_check;

alter table public.visit_tickets
  add column if not exists channel text not null default 'online',
  add column if not exists relationship text not null default 'myself',
  add column if not exists booth_device_id uuid references public.booth_devices (id),
  add column if not exists dependent boolean not null default false;

alter table public.visit_tickets
  add constraint visit_tickets_status_check check (
    status in ('open', 'waiting', 'called', 'in_consultation', 'completed', 'no_show', 'cancelled')
  );

alter table public.visit_tickets
  drop constraint if exists visit_tickets_channel_check;
alter table public.visit_tickets
  add constraint visit_tickets_channel_check check (channel in ('online', 'walk_in'));

alter table public.visit_tickets
  drop constraint if exists visit_tickets_relationship_check;
alter table public.visit_tickets
  add constraint visit_tickets_relationship_check check (
    relationship in ('myself', 'child', 'sister', 'brother', 'mother', 'father', 'grandparent', 'friend', 'other')
  );

alter table public.visit_tickets
  drop constraint if exists visit_tickets_public_code_format;
alter table public.visit_tickets
  add constraint visit_tickets_public_code_format check (public_code ~ '^(RA|BS)-[0-9]{3,}$');

comment on table public.visit_tickets is
  'Speakable visit ticket. RA- is an online booking. BS- is a walk-in booth ticket. The sequence resets each Nairobi day.';

create table public.ticket_daily_sequences (
  channel text not null check (channel in ('online', 'walk_in')),
  service_date date not null,
  last_value integer not null default 0 check (last_value >= 0),
  primary key (channel, service_date)
);

create table public.queue_entries (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null unique references public.visit_tickets (id) on delete restrict,
  patient_id uuid not null references public.patients (id) on delete restrict,
  tariff_id uuid not null references public.visit_tariffs (id) on delete restrict,
  department_code text not null,
  channel text not null check (channel in ('online', 'walk_in')),
  relationship text not null,
  dependent boolean not null default false,
  status text not null check (
    status in ('waiting', 'called', 'in_consultation', 'completed', 'no_show', 'cancelled')
  ),
  created_at timestamptz not null default now(),
  called_at timestamptz,
  called_by uuid references public.doctors (id)
);

create index queue_entries_department_status_idx
  on public.queue_entries (department_code, status, created_at);

create table public.ticket_events (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.visit_tickets (id) on delete restrict,
  event_type text not null check (
    event_type in ('issued', 'queued', 'status_changed', 'speaker_announcement', 'sms_queued', 'vitals_recorded')
  ),
  from_status text,
  to_status text,
  actor_id uuid,
  booth_device_id uuid references public.booth_devices (id),
  detail text,
  created_at timestamptz not null default now()
);

create index ticket_events_ticket_idx on public.ticket_events (ticket_id, created_at);

create table public.visit_vitals (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.visit_tickets (id) on delete restrict,
  patient_id uuid not null references public.patients (id) on delete restrict,
  recorded_by uuid,
  recorded_by_doctor_id uuid references public.doctors (id),
  recorded_by_role text not null check (recorded_by_role in ('doctor', 'staff')),
  temperature_c numeric(4, 1),
  pulse_bpm integer,
  respiratory_rate integer,
  systolic_bp integer,
  diastolic_bp integer,
  spo2_percent integer,
  weight_kg numeric(5, 1),
  height_cm numeric(5, 1),
  notes text,
  created_at timestamptz not null default now(),
  constraint visit_vitals_has_measurement check (
    temperature_c is not null
    or pulse_bpm is not null
    or respiratory_rate is not null
    or systolic_bp is not null
    or spo2_percent is not null
    or weight_kg is not null
    or height_cm is not null
  )
);

comment on table public.visit_vitals is
  'Vitals for one paid ticket. A doctor or triage nurse records them. Admins cannot read this table.';

create index visit_vitals_ticket_idx on public.visit_vitals (ticket_id, created_at desc);

create table public.booth_lookup_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique,
  patient_id uuid not null references public.patients (id) on delete cascade,
  device_id uuid not null references public.booth_devices (id),
  relationship text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.ticket_sms_jobs (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.visit_tickets (id) on delete restrict,
  phone text not null,
  body text not null,
  kind text not null check (kind in ('ticket_assigned', 'about_to_be_called')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  delivery text
);

create index ticket_sms_jobs_unsent_idx on public.ticket_sms_jobs (created_at) where sent_at is null;
create index if not exists patients_phone_idx on public.patients (phone);

-- ---------------------------------------------------------------------------
-- Privileges. Authenticated clients do not write these tables.
-- ---------------------------------------------------------------------------

alter table public.booth_devices enable row level security;
alter table public.booth_lookup_padding enable row level security;
alter table public.patient_guardians enable row level security;
alter table public.ticket_daily_sequences enable row level security;
alter table public.queue_entries enable row level security;
alter table public.ticket_events enable row level security;
alter table public.visit_vitals enable row level security;
alter table public.booth_lookup_tokens enable row level security;
alter table public.ticket_sms_jobs enable row level security;

revoke all on public.booth_devices from public, anon, authenticated;
revoke all on public.booth_lookup_padding from public, anon, authenticated;
revoke all on public.patient_guardians from public, anon, authenticated;
revoke all on public.ticket_daily_sequences from public, anon, authenticated;
revoke all on public.queue_entries from public, anon, authenticated;
revoke all on public.ticket_events from public, anon, authenticated;
revoke all on public.visit_vitals from public, anon, authenticated;
revoke all on public.booth_lookup_tokens from public, anon, authenticated;
revoke all on public.ticket_sms_jobs from public, anon, authenticated;

grant select, insert, update, delete on public.booth_devices to service_role;
grant select, insert, update, delete on public.booth_lookup_padding to service_role;
grant select, insert, update, delete on public.patient_guardians to service_role;
grant select, insert, update, delete on public.ticket_daily_sequences to service_role;
grant select, insert, update, delete on public.queue_entries to service_role;
grant select, insert, update, delete on public.ticket_events to service_role;
grant select, insert, update, delete on public.visit_vitals to service_role;
grant select, insert, update, delete on public.booth_lookup_tokens to service_role;
grant select, insert, update, delete on public.ticket_sms_jobs to service_role;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_action text;
  v_device text := nullif(current_setting('gura.booth_device_id', true), '');
begin
  if tg_op = 'DELETE' then
    v_id := old.id;
  else
    v_id := new.id;
  end if;

  v_action := tg_table_name || '.' || lower(tg_op);
  if tg_table_name = 'patient_reports' then
    if tg_op = 'UPDATE'
       and new.approved_by_doctor is true
       and old.approved_by_doctor is distinct from true then
      v_action := 'report.approve';
    else
      v_action := 'report.save';
    end if;
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail, booth_device_id)
  values (
    auth.uid(),
    v_action,
    tg_table_name,
    v_id,
    'Recorded by the database',
    case when v_device ~* '^[0-9a-f-]{36}$' then v_device::uuid else null end
  );

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create or replace function public.reject_direct_payment_write()
returns trigger
language plpgsql
as $$
declare
  v_settle boolean := coalesce(current_setting('gura.settle_payment', true), '') = 'on';
  v_transition boolean := coalesce(current_setting('gura.ticket_transition', true), '') = 'on';
begin
  if tg_op = 'UPDATE' and v_transition and tg_table_name = 'visit_tickets' then
    if new.patient_id is distinct from old.patient_id
       or new.public_code is distinct from old.public_code
       or new.payment_id is distinct from old.payment_id
       or new.tariff_id is distinct from old.tariff_id
       or new.channel is distinct from old.channel
       or new.relationship is distinct from old.relationship
       or new.booth_device_id is distinct from old.booth_device_id
       or new.dependent is distinct from old.dependent
       or new.issued_at is distinct from old.issued_at then
      raise exception 'Ticket identity cannot be changed' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and v_transition and tg_table_name = 'queue_entries' then
    if new.ticket_id is distinct from old.ticket_id
       or new.patient_id is distinct from old.patient_id
       or new.tariff_id is distinct from old.tariff_id
       or new.department_code is distinct from old.department_code
       or new.channel is distinct from old.channel
       or new.relationship is distinct from old.relationship
       or new.dependent is distinct from old.dependent then
      raise exception 'Queue identity cannot be changed' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and v_settle and tg_table_name = 'booth_devices' then
    if new.id is distinct from old.id
       or new.label is distinct from old.label
       or new.location is distinct from old.location
       or new.key_hash is distinct from old.key_hash
       or new.active is distinct from old.active then
      raise exception 'Booth device credentials cannot be changed this way' using errcode = '42501';
    end if;
    return new;
  end if;

  if not v_settle then
    raise exception 'Payments, tickets, and queue rows are written only by hospital functions'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists booth_devices_no_direct_write on public.booth_devices;
create trigger booth_devices_no_direct_write
  before update or delete on public.booth_devices
  for each row execute function public.reject_direct_payment_write();

drop trigger if exists queue_entries_no_direct_write on public.queue_entries;
create trigger queue_entries_no_direct_write
  before insert or update or delete on public.queue_entries
  for each row execute function public.reject_direct_payment_write();

drop trigger if exists ticket_events_no_direct_write on public.ticket_events;
create trigger ticket_events_no_direct_write
  before insert or update or delete on public.ticket_events
  for each row execute function public.reject_direct_payment_write();

drop trigger if exists ticket_events_immutable on public.ticket_events;
create trigger ticket_events_immutable
  before update or delete on public.ticket_events
  for each row execute function public.audit_log_immutable();

drop trigger if exists visit_vitals_no_direct_write on public.visit_vitals;
create trigger visit_vitals_no_direct_write
  before insert or update or delete on public.visit_vitals
  for each row execute function public.reject_direct_payment_write();

drop trigger if exists visit_vitals_immutable on public.visit_vitals;
create trigger visit_vitals_immutable
  before update or delete on public.visit_vitals
  for each row execute function public.audit_log_immutable();

drop trigger if exists ticket_sequences_no_direct_write on public.ticket_daily_sequences;
create trigger ticket_sequences_no_direct_write
  before insert or update or delete on public.ticket_daily_sequences
  for each row execute function public.reject_direct_payment_write();

drop trigger if exists booth_tokens_no_direct_write on public.booth_lookup_tokens;
create trigger booth_tokens_no_direct_write
  before insert or update or delete on public.booth_lookup_tokens
  for each row execute function public.reject_direct_payment_write();

drop trigger if exists guardians_no_direct_write on public.patient_guardians;
create trigger guardians_no_direct_write
  before insert or update or delete on public.patient_guardians
  for each row execute function public.reject_direct_payment_write();

create or replace function public.block_booth_patient_overwrite()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('gura.booth_device_id', true), '') <> '' then
    raise exception 'The booth cannot change an existing patient record' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists patients_no_booth_overwrite on public.patients;
create trigger patients_no_booth_overwrite
  before update on public.patients
  for each row execute function public.block_booth_patient_overwrite();

revoke all on function public.block_booth_patient_overwrite() from public, anon, authenticated;

-- Admins keep operational dashboards. They do not read diagnoses, notes, or vitals.
drop policy if exists "reports_select" on public.patient_reports;
create policy "reports_select"
  on public.patient_reports for select
  to authenticated
  using (
    doctor_id = public.current_doctor_id()
    or public.doctor_owns_patient(patient_id)
  );

drop policy if exists "reports_insert_doctor" on public.patient_reports;
create policy "reports_insert_doctor"
  on public.patient_reports for insert
  to authenticated
  with check (
    doctor_id = public.current_doctor_id()
    and public.doctor_owns_patient(patient_id)
  );

drop policy if exists "reports_update_doctor" on public.patient_reports;
create policy "reports_update_doctor"
  on public.patient_reports for update
  to authenticated
  using (
    doctor_id = public.current_doctor_id()
    and public.doctor_owns_patient(patient_id)
  )
  with check (
    doctor_id = public.current_doctor_id()
    and public.doctor_owns_patient(patient_id)
  );

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.mask_person_name(p_name text)
returns text
language sql
immutable
as $$
  select case
    when coalesce(trim(p_name), '') = '' then null
    when position(' ' in trim(p_name)) = 0 then trim(p_name)
    else split_part(trim(p_name), ' ', 1) || ' ' || left(split_part(trim(p_name), ' ', 2), 1) || '.'
  end
$$;

revoke all on function public.mask_person_name(text) from public, anon, authenticated;

create or replace function public.normalize_relationship(p_relationship text)
returns text
language sql
immutable
as $$
  select case lower(trim(coalesce(p_relationship, '')))
    when 'myself' then 'myself'
    when 'child' then 'child'
    when 'sister' then 'sister'
    when 'brother' then 'brother'
    when 'mother' then 'mother'
    when 'father' then 'father'
    when 'grandparent' then 'grandparent'
    when 'friend' then 'friend'
    when 'other' then 'other'
    else null
  end
$$;

revoke all on function public.normalize_relationship(text) from public, anon, authenticated;

create or replace function public.clean_person_name(p_name text)
returns text
language plpgsql
immutable
as $$
declare
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if v_name !~ '^[[:alpha:]][[:alpha:]'' .-]{3,78}$' or position(' ' in v_name) = 0 then
    return null;
  end if;
  return v_name;
end;
$$;

revoke all on function public.clean_person_name(text) from public, anon, authenticated;

create or replace function public.normalize_national_id(p_national_id text)
returns text
language plpgsql
immutable
as $$
declare
  v_national_id text := regexp_replace(coalesce(p_national_id, ''), '[^0-9]', '', 'g');
begin
  if coalesce(trim(p_national_id), '') = '' then
    return null;
  end if;
  if coalesce(p_national_id, '') !~ '^[0-9[:space:]-]+$'
     or length(v_national_id) < 6
     or length(v_national_id) > 12 then
    return null;
  end if;
  return v_national_id;
end;
$$;

revoke all on function public.normalize_national_id(text) from public, anon, authenticated;

create or replace function public.ticket_transition_allowed(p_from text, p_to text)
returns boolean
language sql
immutable
as $$
  select case
    when p_from = 'open' and p_to in ('waiting', 'cancelled') then true
    when p_from = 'waiting' and p_to in ('no_show', 'cancelled') then true
    when p_from = 'called' and p_to in ('in_consultation', 'no_show', 'cancelled') then true
    when p_from = 'in_consultation' and p_to in ('completed', 'cancelled') then true
    else false
  end
$$;

revoke all on function public.ticket_transition_allowed(text, text) from public, anon, authenticated;

create or replace function public.next_speakable_ticket_code(p_channel text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date date := (now() at time zone 'Africa/Nairobi')::date;
  v_n integer;
  v_prefix text;
begin
  if p_channel not in ('online', 'walk_in') then
    raise exception 'Unknown ticket channel' using errcode = '22023';
  end if;
  if coalesce(current_setting('gura.settle_payment', true), '') is distinct from 'on' then
    raise exception 'Ticket numbers are issued only when a payment settles' using errcode = '42501';
  end if;

  insert into public.ticket_daily_sequences (channel, service_date, last_value)
  values (p_channel, v_date, 1)
  on conflict (channel, service_date)
  do update set last_value = public.ticket_daily_sequences.last_value + 1
  returning last_value into v_n;

  v_prefix := case when p_channel = 'online' then 'RA-' else 'BS-' end;
  return v_prefix || lpad(v_n::text, 3, '0');
end;
$$;

revoke all on function public.next_speakable_ticket_code(text) from public, anon, authenticated, service_role;

create or replace function public.assert_booth_device(p_device_key text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
begin
  if coalesce(length(trim(p_device_key)), 0) < 8 then
    raise exception 'Booth is not available' using errcode = '42501';
  end if;
  select id into v_id
    from public.booth_devices
   where key_hash = extensions.digest(trim(p_device_key), 'sha256')
     and active;
  if v_id is null then
    raise exception 'Booth is not available' using errcode = '42501';
  end if;
  perform set_config('gura.booth_device_id', v_id::text, true);
  perform set_config('gura.settle_payment', 'on', true);
  update public.booth_devices set last_seen_at = now() where id = v_id;
  return v_id;
end;
$$;

revoke all on function public.assert_booth_device(text) from public, anon, authenticated, service_role;

create or replace function public.issue_booth_token(
  p_patient_id uuid,
  p_device_id uuid,
  p_relationship text
) returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  insert into public.booth_lookup_tokens (token_hash, patient_id, device_id, relationship, expires_at)
  values (
    extensions.digest(v_token, 'sha256'),
    p_patient_id,
    p_device_id,
    p_relationship,
    now() + interval '10 minutes'
  );
  return v_token;
end;
$$;

revoke all on function public.issue_booth_token(uuid, uuid, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Booth lookup. One response for a miss, a bad value, and an unknown chart.
-- ---------------------------------------------------------------------------

create or replace function public.booth_lookup_patient(
  p_device_key text,
  p_relationship text,
  p_phone text,
  p_national_id text default null,
  p_full_name text default null
) returns table (
  outcome text,
  masked_name text,
  lookup_token text,
  account_activated boolean
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_device uuid;
  v_rel text;
  v_phone text;
  v_national_id text;
  v_name text;
  v_subject text;
  v_hits integer := 0;
  v_match uuid;
  v_row record;
  v_dummy text;
  v_activated boolean := false;
  v_masked text;
  v_token text;
begin
  v_device := public.assert_booth_device(p_device_key);
  v_rel := public.normalize_relationship(p_relationship);
  v_phone := public.normalize_ke_phone(p_phone);
  v_subject := encode(extensions.digest(coalesce(v_phone, left(trim(coalesce(p_phone, '')), 40), 'empty'), 'sha256'), 'hex');

  if not public.consume_auth_rate('booth-lookup-device:' || v_device::text, 40, interval '10 minutes')
     or not public.consume_auth_rate('booth-lookup-phone:' || v_subject, 8, interval '10 minutes') then
    insert into public.audit_log (actor_id, action, target_table, target_id, detail, booth_device_id)
    values (null, 'booth.lookup', 'booth_devices', v_device, 'Booth lookup attempted. Phone, ID, and name omitted.', v_device);
    outcome := 'limited';
    masked_name := null;
    lookup_token := null;
    account_activated := false;
    return next;
    return;
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail, booth_device_id)
  values (null, 'booth.lookup', 'booth_devices', v_device, 'Booth lookup attempted. Phone, ID, and name omitted.', v_device);

  if v_rel is null or v_phone is null then
    outcome := 'unmatched';
    masked_name := null;
    lookup_token := null;
    account_activated := false;
    return next;
    return;
  end if;

  if v_rel = 'myself' then
    v_national_id := public.normalize_national_id(p_national_id);
    if v_national_id is null then
      outcome := 'unmatched';
      masked_name := null;
      lookup_token := null;
      account_activated := false;
      return next;
      return;
    end if;

    for v_row in
      select p.id
        from public.patients p
        join public.patient_identity_verifications v on v.patient_id = p.id
       where p.phone = v_phone
    loop
      if public.patient_phone_and_id_match(v_row.id, v_phone, v_national_id) then
        v_hits := v_hits + 1;
        v_match := v_row.id;
      end if;
    end loop;

    if v_hits = 0 then
      select national_id_hash into v_dummy from public.booth_lookup_padding where id = 1;
      perform extensions.crypt(v_national_id, v_dummy);
    end if;
  else
    v_name := public.clean_person_name(p_full_name);
    if v_name is null then
      outcome := 'unmatched';
      masked_name := null;
      lookup_token := null;
      account_activated := false;
      return next;
      return;
    end if;

    select count(*) into v_hits
      from public.patients p
     where p.phone = v_phone
       and lower(regexp_replace(trim(p.full_name), '\s+', ' ', 'g')) = lower(v_name);

    if v_hits = 1 then
      select p.id into v_match
        from public.patients p
       where p.phone = v_phone
         and lower(regexp_replace(trim(p.full_name), '\s+', ' ', 'g')) = lower(v_name);
    end if;
  end if;

  if v_hits is distinct from 1 or v_match is null then
    outcome := 'unmatched';
    masked_name := null;
    lookup_token := null;
    account_activated := false;
    return next;
    return;
  end if;

  select public.mask_person_name(p.full_name), p.profile_id is not null
    into v_masked, v_activated
    from public.patients p
   where p.id = v_match;

  v_token := public.issue_booth_token(v_match, v_device, v_rel);
  outcome := 'matched';
  masked_name := v_masked;
  lookup_token := v_token;
  account_activated := coalesce(v_activated, false);
  return next;
end;
$$;

-- ---------------------------------------------------------------------------
-- New chart. Always an insert. Never an update of someone already on file.
-- ---------------------------------------------------------------------------

create or replace function public.booth_register_patient(
  p_device_key text,
  p_relationship text,
  p_full_name text,
  p_dob date,
  p_phone text,
  p_national_id text default null,
  p_guardian_national_id text default null
) returns table (
  outcome text,
  masked_name text,
  lookup_token text,
  account_activated boolean
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_device uuid;
  v_rel text;
  v_name text;
  v_phone text;
  v_national_id text;
  v_guardian_id text;
  v_age integer;
  v_patient uuid;
  v_token text;
begin
  v_device := public.assert_booth_device(p_device_key);
  if not public.consume_auth_rate('booth-register-device:' || v_device::text, 20, interval '10 minutes') then
    raise exception 'Please wait a moment and try again.' using errcode = '42501';
  end if;

  v_rel := public.normalize_relationship(p_relationship);
  v_name := public.clean_person_name(p_full_name);
  v_phone := public.normalize_ke_phone(p_phone);
  v_national_id := public.normalize_national_id(p_national_id);
  v_guardian_id := public.normalize_national_id(p_guardian_national_id);

  if v_rel is null or v_name is null or v_phone is null or p_dob is null
     or p_dob > current_date or p_dob < date '1900-01-01' then
    raise exception 'Check the name, date of birth, phone number, and identity details.' using errcode = '22023';
  end if;
  if coalesce(trim(p_national_id), '') <> '' and v_national_id is null then
    raise exception 'Check the name, date of birth, phone number, and identity details.' using errcode = '22023';
  end if;
  if coalesce(trim(p_guardian_national_id), '') <> '' and v_guardian_id is null then
    raise exception 'Check the name, date of birth, phone number, and identity details.' using errcode = '22023';
  end if;

  v_age := date_part('year', age(current_date, p_dob))::integer;
  if v_age >= 18 and v_national_id is null then
    raise exception 'Check the name, date of birth, phone number, and identity details.' using errcode = '22023';
  end if;

  insert into public.patients (full_name, dob, phone)
  values (v_name, p_dob, v_phone)
  returning id into v_patient;

  if v_national_id is not null then
    insert into public.patient_identity_verifications (patient_id, national_id_hash, updated_by, booth_device_id)
    values (
      v_patient,
      extensions.crypt(v_national_id, extensions.gen_salt('bf', 12)),
      null,
      v_device
    );
  end if;

  if v_rel <> 'myself' then
    insert into public.patient_guardians (patient_id, relationship, phone, national_id_hash, booth_device_id)
    values (
      v_patient,
      v_rel,
      v_phone,
      case
        when v_guardian_id is null then null
        else extensions.crypt(v_guardian_id, extensions.gen_salt('bf', 12))
      end,
      v_device
    );
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail, booth_device_id)
  values (
    null,
    'booth.patient_registered',
    'patients',
    v_patient,
    'New unlinked patient created at the booth. National ID omitted.',
    v_device
  );

  v_token := public.issue_booth_token(v_patient, v_device, v_rel);
  outcome := 'created';
  masked_name := public.mask_person_name(v_name);
  lookup_token := v_token;
  account_activated := false;
  return next;
end;
$$;

create or replace function public.begin_booth_checkout(
  p_device_key text,
  p_lookup_token text,
  p_tariff_id uuid,
  p_provider text
) returns table (
  payment_id uuid,
  client_secret text,
  amount_ksh integer,
  tariff_name text,
  provider public.payment_provider
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_device uuid;
  v_token public.booth_lookup_tokens%rowtype;
  v_tariff public.visit_tariffs%rowtype;
  v_secret text;
  v_payment uuid;
begin
  v_device := public.assert_booth_device(p_device_key);
  if p_provider not in ('test', 'mpesa') then
    raise exception 'Payment could not be started' using errcode = '22023';
  end if;
  if not public.consume_auth_rate('booth-pay-device:' || v_device::text, 20, interval '10 minutes') then
    raise exception 'Please wait a moment and try again.' using errcode = '42501';
  end if;

  select * into v_tariff
    from public.visit_tariffs t
   where t.id = p_tariff_id
     and t.active;
  if v_tariff.id is null then
    raise exception 'That visit is not available' using errcode = '22023';
  end if;

  select * into v_token
    from public.booth_lookup_tokens
   where token_hash = extensions.digest(coalesce(p_lookup_token, ''), 'sha256')
     and device_id = v_device
     and used_at is null
     and expires_at > now()
   for update;
  if v_token.id is null then
    raise exception 'Confirm who is being treated, then try the payment again.' using errcode = '22023';
  end if;

  update public.booth_lookup_tokens
     set used_at = now()
   where id = v_token.id;

  v_secret := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.visit_payments (
    patient_id, tariff_id, amount_ksh, provider, status, client_secret_hash, checkout_by,
    channel, relationship, booth_device_id
  ) values (
    v_token.patient_id,
    v_tariff.id,
    v_tariff.amount_ksh,
    p_provider::public.payment_provider,
    'pending',
    extensions.digest(v_secret, 'sha256'),
    null,
    'walk_in',
    v_token.relationship,
    v_device
  )
  returning id into v_payment;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail, booth_device_id)
  values (
    null,
    'visit.payment_started',
    'visit_payments',
    v_payment,
    'Walk-in booth checkout started. National ID omitted.',
    v_device
  );

  payment_id := v_payment;
  client_secret := v_secret;
  amount_ksh := v_tariff.amount_ksh;
  tariff_name := v_tariff.name;
  provider := p_provider::public.payment_provider;
  return next;
end;
$$;

-- ---------------------------------------------------------------------------
-- Settle: short code, waiting-bay queue, SMS job. Online and walk-in.
-- ---------------------------------------------------------------------------

drop function if exists public.settle_visit_payment(uuid, text, text);

create or replace function public.settle_visit_payment(
  p_payment_id uuid,
  p_client_secret text,
  p_provider_reference text
) returns table (
  ticket_id uuid,
  public_code text,
  amount_ksh integer,
  tariff_name text,
  issued_at timestamptz,
  patient_name text,
  channel text,
  account_activated boolean,
  relationship text,
  dependent boolean
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_payment public.visit_payments%rowtype;
  v_tariff public.visit_tariffs%rowtype;
  v_code text;
  v_ticket uuid;
  v_issued timestamptz;
  v_channel text;
  v_relationship text;
  v_dependent boolean;
  v_patient_name text;
  v_phone text;
  v_activated boolean;
  v_status text;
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

  select * into v_tariff from public.visit_tariffs t where t.id = v_payment.tariff_id;
  v_channel := coalesce(v_payment.channel, 'online');
  v_relationship := coalesce(v_payment.relationship, 'myself');
  v_dependent := v_relationship <> 'myself';

  select p.full_name, p.phone, p.profile_id is not null
    into v_patient_name, v_phone, v_activated
    from public.patients p
   where p.id = v_payment.patient_id;

  if v_payment.status = 'succeeded' then
    select tk.id, tk.public_code, tk.issued_at, tk.status, tk.channel, tk.relationship, tk.dependent
      into v_ticket, v_code, v_issued, v_status, v_channel, v_relationship, v_dependent
      from public.visit_tickets tk
     where tk.payment_id = v_payment.id;

    if v_ticket is not null and v_status = 'open' then
      perform set_config('gura.ticket_transition', 'on', true);
      update public.visit_tickets set status = 'waiting' where id = v_ticket;
      v_status := 'waiting';
    end if;

    if v_ticket is not null and not exists (
      select 1 from public.queue_entries q where q.ticket_id = v_ticket
    ) then
      insert into public.queue_entries (
        ticket_id, patient_id, tariff_id, department_code, channel, relationship, dependent, status
      ) values (
        v_ticket, v_payment.patient_id, v_payment.tariff_id, coalesce(v_tariff.code, 'general-consultation'),
        v_channel, v_relationship, v_dependent, 'waiting'
      );
    end if;

    ticket_id := v_ticket;
    public_code := v_code;
    amount_ksh := v_payment.amount_ksh;
    tariff_name := v_tariff.name;
    issued_at := v_issued;
    patient_name := v_patient_name;
    channel := v_channel;
    account_activated := coalesce(v_activated, false);
    relationship := v_relationship;
    dependent := coalesce(v_dependent, false);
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
    v_code := public.next_speakable_ticket_code(v_channel);
    begin
      insert into public.visit_tickets (
        public_code, patient_id, payment_id, tariff_id, status, channel, relationship, booth_device_id, dependent
      ) values (
        v_code, v_payment.patient_id, v_payment.id, v_payment.tariff_id, 'waiting',
        v_channel, v_relationship, v_payment.booth_device_id, v_dependent
      )
      returning visit_tickets.id, visit_tickets.issued_at into v_ticket, v_issued;
      exit;
    exception when unique_violation then
      null;
    end;
  end loop;

  insert into public.queue_entries (
    ticket_id, patient_id, tariff_id, department_code, channel, relationship, dependent, status
  ) values (
    v_ticket,
    v_payment.patient_id,
    v_payment.tariff_id,
    coalesce(v_tariff.code, 'general-consultation'),
    v_channel,
    v_relationship,
    v_dependent,
    'waiting'
  );

  insert into public.ticket_events (ticket_id, event_type, to_status, booth_device_id, detail)
  values
    (v_ticket, 'issued', 'waiting', v_payment.booth_device_id, 'Ticket issued after a confirmed payment.'),
    (v_ticket, 'queued', 'waiting', v_payment.booth_device_id, 'Placed in the waiting-bay queue.');

  if v_phone is not null and not exists (
    select 1 from public.ticket_sms_jobs j
     where j.ticket_id = v_ticket and j.kind = 'ticket_assigned'
  ) then
    insert into public.ticket_sms_jobs (ticket_id, phone, body, kind)
    values (
      v_ticket,
      v_phone,
      'Gura Hospital: Ticket ' || v_code || ' is in the ' || coalesce(v_tariff.name, 'visit') || ' queue. Please wait to be called.',
      'ticket_assigned'
    );
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail, booth_device_id)
  values (
    v_payment.checkout_by,
    'visit.ticket_issued',
    'visit_tickets',
    v_ticket,
    'Ticket issued and placed in the waiting queue. National ID omitted.',
    v_payment.booth_device_id
  );

  ticket_id := v_ticket;
  public_code := v_code;
  amount_ksh := v_payment.amount_ksh;
  tariff_name := v_tariff.name;
  issued_at := v_issued;
  patient_name := v_patient_name;
  channel := v_channel;
  account_activated := coalesce(v_activated, false);
  relationship := v_relationship;
  dependent := v_dependent;
  return next;
end;
$$;

create or replace function public.note_ticket_sms(p_job_id uuid, p_delivery text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job public.ticket_sms_jobs%rowtype;
begin
  if p_delivery not in ('twilio', 'simulator', 'failed') then
    raise exception 'Unknown SMS delivery' using errcode = '22023';
  end if;
  perform set_config('gura.settle_payment', 'on', true);
  select * into v_job from public.ticket_sms_jobs where id = p_job_id for update;
  if v_job.id is null or v_job.sent_at is not null then
    return;
  end if;
  update public.ticket_sms_jobs
     set sent_at = now(),
         delivery = p_delivery
   where id = v_job.id;
  if p_delivery <> 'failed' then
    insert into public.ticket_events (ticket_id, event_type, detail)
    values (v_job.ticket_id, 'sms_queued', 'Ticket SMS queued. Message body omitted.');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Doctor queue, call, vitals. Admins get counts only.
-- ---------------------------------------------------------------------------

create or replace function public.require_doctor_actor(p_actor uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_doctor uuid;
begin
  select d.id into v_doctor
    from public.profiles pr
    join public.doctors d on d.profile_id = pr.id
   where pr.id = p_actor
     and pr.role = 'doctor';
  if v_doctor is null then
    raise exception 'Only a doctor can do that' using errcode = '42501';
  end if;
  return v_doctor;
end;
$$;

revoke all on function public.require_doctor_actor(uuid) from public, anon, authenticated, service_role;

create or replace function public.apply_ticket_status(
  p_ticket_id uuid,
  p_next text,
  p_event text,
  p_actor uuid,
  p_doctor uuid,
  p_detail text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.visit_tickets%rowtype;
begin
  perform set_config('gura.settle_payment', 'on', true);
  perform set_config('gura.ticket_transition', 'on', true);

  select * into v_ticket from public.visit_tickets where id = p_ticket_id for update;
  if v_ticket.id is null then
    raise exception 'Ticket not found' using errcode = 'P0002';
  end if;
  if not public.ticket_transition_allowed(v_ticket.status, p_next)
     and not (v_ticket.status = 'waiting' and p_next = 'called' and p_event = 'speaker_announcement') then
    raise exception 'That ticket cannot move to the requested state' using errcode = '22023';
  end if;

  update public.visit_tickets set status = p_next where id = v_ticket.id;
  update public.queue_entries
     set status = p_next,
         called_at = case when p_next = 'called' then now() else called_at end,
         called_by = case when p_next = 'called' then p_doctor else called_by end
   where ticket_id = v_ticket.id;

  insert into public.ticket_events (ticket_id, event_type, from_status, to_status, actor_id, detail)
  values (v_ticket.id, p_event, v_ticket.status, p_next, p_actor, p_detail);
end;
$$;

revoke all on function public.apply_ticket_status(uuid, text, text, uuid, uuid, text) from public, anon, authenticated, service_role;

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
    t.issued_at;
end;
$$;

create or replace function public.call_ticket(p_ticket_id uuid, p_actor_id uuid)
returns table (
  ticket_id uuid,
  public_code text,
  patient_name text,
  status text,
  announcement text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doctor uuid;
  v_ticket public.visit_tickets%rowtype;
  v_name text;
  v_phone text;
  v_service text;
  v_announce text;
begin
  v_doctor := public.require_doctor_actor(p_actor_id);
  select * into v_ticket from public.visit_tickets where id = p_ticket_id;
  if v_ticket.id is null then
    raise exception 'Ticket not found' using errcode = 'P0002';
  end if;

  select p.full_name, p.phone, tar.name
    into v_name, v_phone, v_service
    from public.patients p
    join public.visit_tariffs tar on tar.id = v_ticket.tariff_id
   where p.id = v_ticket.patient_id;

  v_announce := 'Announce ' || v_ticket.public_code || '. ' || coalesce(v_name, 'Patient') || '. ' || coalesce(v_service, 'Visit') || '.';

  if v_ticket.status = 'called' then
    ticket_id := v_ticket.id;
    public_code := v_ticket.public_code;
    patient_name := v_name;
    status := v_ticket.status;
    announcement := v_announce;
    return next;
    return;
  end if;

  if v_ticket.status is distinct from 'waiting' then
    raise exception 'This ticket cannot be called' using errcode = '22023';
  end if;

  perform public.apply_ticket_status(
    v_ticket.id,
    'called',
    'speaker_announcement',
    p_actor_id,
    v_doctor,
    v_announce
  );

  if v_phone is not null and not exists (
    select 1 from public.ticket_sms_jobs j
     where j.ticket_id = v_ticket.id
       and j.kind = 'about_to_be_called'
       and j.sent_at is null
  ) then
    perform set_config('gura.settle_payment', 'on', true);
    insert into public.ticket_sms_jobs (ticket_id, phone, body, kind)
    values (
      v_ticket.id,
      v_phone,
      'Gura Hospital: Ticket ' || v_ticket.public_code || ' will be called shortly for ' || coalesce(v_service, 'the visit') || '. Please come to the waiting bay.',
      'about_to_be_called'
    );
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (
    p_actor_id,
    'queue.ticket_called',
    'visit_tickets',
    v_ticket.id,
    'Doctor called a paid ticket. Phone number omitted.'
  );

  ticket_id := v_ticket.id;
  public_code := v_ticket.public_code;
  patient_name := v_name;
  status := 'called';
  announcement := v_announce;
  return next;
end;
$$;

create or replace function public.transition_visit_ticket(p_ticket_id uuid, p_status text)
returns table (
  ticket_id uuid,
  public_code text,
  status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doctor uuid;
  v_ticket public.visit_tickets%rowtype;
begin
  if auth.uid() is null or public.current_role() is distinct from 'doctor'::public.app_role then
    raise exception 'Only a doctor can update a ticket' using errcode = '42501';
  end if;
  v_doctor := public.current_doctor_id();
  if v_doctor is null then
    raise exception 'Only a doctor can update a ticket' using errcode = '42501';
  end if;
  if p_status not in ('in_consultation', 'completed', 'no_show', 'cancelled') then
    raise exception 'That ticket cannot move to the requested state' using errcode = '22023';
  end if;

  select * into v_ticket from public.visit_tickets where id = p_ticket_id;
  if v_ticket.id is null then
    raise exception 'Ticket not found' using errcode = 'P0002';
  end if;

  perform public.apply_ticket_status(
    v_ticket.id,
    p_status,
    'status_changed',
    auth.uid(),
    v_doctor,
    'Doctor updated the ticket state.'
  );

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'queue.status_changed', 'visit_tickets', v_ticket.id, 'Ticket state updated. Clinical notes omitted.');

  ticket_id := v_ticket.id;
  public_code := v_ticket.public_code;
  status := p_status;
  return next;
end;
$$;

create or replace function public.record_visit_vitals(
  p_ticket_id uuid,
  p_temperature_c numeric default null,
  p_pulse_bpm integer default null,
  p_respiratory_rate integer default null,
  p_systolic_bp integer default null,
  p_diastolic_bp integer default null,
  p_spo2_percent integer default null,
  p_weight_kg numeric default null,
  p_height_cm numeric default null,
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
  v_ticket public.visit_tickets%rowtype;
  v_id uuid;
  v_notes text := nullif(left(trim(coalesce(p_notes, '')), 400), '');
  v_doctor uuid;
begin
  v_role := public.current_role();
  if v_role is null or v_role not in ('doctor', 'staff') then
    raise exception 'Only a doctor or triage nurse can record vitals' using errcode = '42501';
  end if;
  if p_temperature_c is not null and (p_temperature_c < 30 or p_temperature_c > 45) then
    raise exception 'Check the vital signs and try again.' using errcode = '22023';
  end if;
  if p_pulse_bpm is not null and (p_pulse_bpm < 20 or p_pulse_bpm > 250) then
    raise exception 'Check the vital signs and try again.' using errcode = '22023';
  end if;
  if p_respiratory_rate is not null and (p_respiratory_rate < 5 or p_respiratory_rate > 80) then
    raise exception 'Check the vital signs and try again.' using errcode = '22023';
  end if;
  if p_systolic_bp is not null and (p_systolic_bp < 50 or p_systolic_bp > 250) then
    raise exception 'Check the vital signs and try again.' using errcode = '22023';
  end if;
  if p_diastolic_bp is not null and (p_diastolic_bp < 20 or p_diastolic_bp > 150) then
    raise exception 'Check the vital signs and try again.' using errcode = '22023';
  end if;
  if p_systolic_bp is not null and p_diastolic_bp is not null and p_systolic_bp <= p_diastolic_bp then
    raise exception 'Check the vital signs and try again.' using errcode = '22023';
  end if;
  if p_spo2_percent is not null and (p_spo2_percent < 50 or p_spo2_percent > 100) then
    raise exception 'Check the vital signs and try again.' using errcode = '22023';
  end if;
  if p_weight_kg is not null and (p_weight_kg < 1 or p_weight_kg > 400) then
    raise exception 'Check the vital signs and try again.' using errcode = '22023';
  end if;
  if p_height_cm is not null and (p_height_cm < 30 or p_height_cm > 250) then
    raise exception 'Check the vital signs and try again.' using errcode = '22023';
  end if;
  if p_temperature_c is null and p_pulse_bpm is null and p_respiratory_rate is null
     and p_systolic_bp is null and p_spo2_percent is null and p_weight_kg is null and p_height_cm is null then
    raise exception 'Enter at least one vital sign.' using errcode = '22023';
  end if;

  select * into v_ticket from public.visit_tickets where id = p_ticket_id;
  if v_ticket.id is null then
    raise exception 'Ticket not found' using errcode = 'P0002';
  end if;

  v_doctor := public.current_doctor_id();
  perform set_config('gura.settle_payment', 'on', true);
  insert into public.visit_vitals (
    ticket_id, patient_id, recorded_by, recorded_by_doctor_id, recorded_by_role,
    temperature_c, pulse_bpm, respiratory_rate, systolic_bp, diastolic_bp, spo2_percent,
    weight_kg, height_cm, notes
  ) values (
    v_ticket.id, v_ticket.patient_id, auth.uid(), v_doctor, v_role::text,
    p_temperature_c, p_pulse_bpm, p_respiratory_rate, p_systolic_bp, p_diastolic_bp, p_spo2_percent,
    p_weight_kg, p_height_cm, v_notes
  )
  returning id into v_id;

  insert into public.ticket_events (ticket_id, event_type, actor_id, detail)
  values (v_ticket.id, 'vitals_recorded', auth.uid(), 'Vitals recorded. Measurements omitted.');

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), 'visit.vitals_recorded', 'visit_vitals', v_id, 'Vitals recorded for a ticket. Measurements omitted.');

  return v_id;
end;
$$;

create or replace function public.list_ticket_vitals(p_ticket_id uuid)
returns table (
  id uuid,
  temperature_c numeric,
  pulse_bpm integer,
  respiratory_rate integer,
  systolic_bp integer,
  diastolic_bp integer,
  spo2_percent integer,
  weight_kg numeric,
  height_cm numeric,
  notes text,
  recorded_by_role text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.current_role() is null or public.current_role() not in ('doctor', 'staff') then
    raise exception 'Only a doctor or triage nurse can read vitals' using errcode = '42501';
  end if;
  return query
  select
    v.id, v.temperature_c, v.pulse_bpm, v.respiratory_rate, v.systolic_bp, v.diastolic_bp,
    v.spo2_percent, v.weight_kg, v.height_cm, v.notes, v.recorded_by_role, v.created_at
  from public.visit_vitals v
  where v.ticket_id = p_ticket_id
  order by v.created_at desc;
end;
$$;

create or replace function public.admin_operations_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can view operational counts' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'payments', (
      select jsonb_build_object(
        'pending', count(*) filter (where status = 'pending'),
        'succeeded', count(*) filter (where status = 'succeeded'),
        'failed', count(*) filter (where status = 'failed')
      )
      from public.visit_payments
    ),
    'tickets', (
      select jsonb_build_object(
        'waiting', count(*) filter (where status = 'waiting'),
        'called', count(*) filter (where status = 'called'),
        'in_consultation', count(*) filter (where status = 'in_consultation'),
        'completed', count(*) filter (where status = 'completed'),
        'online', count(*) filter (where channel = 'online'),
        'walk_in', count(*) filter (where channel = 'walk_in')
      )
      from public.visit_tickets
    ),
    'departments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'department_code', department_code,
        'waiting', waiting
      ) order by department_code), '[]'::jsonb)
      from (
        select department_code, count(*) filter (where status = 'waiting') as waiting
          from public.queue_entries
         group by department_code
      ) counts
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.booth_lookup_patient(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.booth_lookup_patient(text, text, text, text, text) to service_role;

revoke all on function public.booth_register_patient(text, text, text, date, text, text, text) from public, anon, authenticated;
grant execute on function public.booth_register_patient(text, text, text, date, text, text, text) to service_role;

revoke all on function public.begin_booth_checkout(text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.begin_booth_checkout(text, text, uuid, text) to service_role;

revoke all on function public.settle_visit_payment(uuid, text, text) from public, anon, authenticated;
grant execute on function public.settle_visit_payment(uuid, text, text) to service_role;

revoke all on function public.note_ticket_sms(uuid, text) from public, anon, authenticated;
grant execute on function public.note_ticket_sms(uuid, text) to service_role;

revoke all on function public.call_ticket(uuid, uuid) from public, anon, authenticated;
grant execute on function public.call_ticket(uuid, uuid) to service_role;

revoke all on function public.list_paid_ticket_queue(text) from public, anon;
grant execute on function public.list_paid_ticket_queue(text) to authenticated;

revoke all on function public.transition_visit_ticket(uuid, text) from public, anon;
grant execute on function public.transition_visit_ticket(uuid, text) to authenticated;

revoke all on function public.record_visit_vitals(uuid, numeric, integer, integer, integer, integer, integer, numeric, numeric, text) from public, anon;
grant execute on function public.record_visit_vitals(uuid, numeric, integer, integer, integer, integer, integer, numeric, numeric, text) to authenticated;

revoke all on function public.list_ticket_vitals(uuid) from public, anon;
grant execute on function public.list_ticket_vitals(uuid) to authenticated;

revoke all on function public.admin_operations_summary() from public, anon;
grant execute on function public.admin_operations_summary() to authenticated;

-- ---------------------------------------------------------------------------
-- Outpatient services used at large Kenyan hospitals. 1 GR = 50 KSh.
-- ---------------------------------------------------------------------------

update public.visit_tariffs
   set name = 'General Consultation (OPD)',
       description = 'Adult outpatient consultation. Queue: General OPD.',
       amount_ksh = 1500,
       department_code = 'general-consultation',
       department_name = 'General Consultation (OPD)',
       sort_order = 1,
       active = true
 where code = 'general-consultation';

update public.visit_tariffs
   set name = 'Follow-up Visit',
       description = 'Return visit after an earlier consultation. Queue: Follow-up.',
       amount_ksh = 1000,
       department_code = 'follow-up',
       department_name = 'Follow-up Visit',
       sort_order = 2,
       active = true
 where code = 'follow-up';

update public.visit_tariffs
   set name = 'Specialist Consultation',
       description = 'Consultant outpatient review. Queue: Specialist clinic.',
       amount_ksh = 3000,
       department_code = 'specialist-consultation',
       department_name = 'Specialist Consultation',
       sort_order = 12,
       active = true
 where code = 'specialist-consultation';

insert into public.visit_tariffs (id, code, name, description, amount_ksh, department_code, department_name, sort_order)
values
  (
    '71000000-0000-0000-0000-000000000004',
    'paediatrics',
    'Paediatrics & Well-Baby',
    'Children and well-baby clinic. Queue: Paediatrics.',
    2000,
    'paediatrics',
    'Paediatrics & Well-Baby',
    3
  ),
  (
    '71000000-0000-0000-0000-000000000005',
    'maternal',
    'Maternal, Antenatal & OB/GYN',
    'Antenatal, postnatal, and gynaecology clinic. Queue: Maternal health.',
    2500,
    'maternal',
    'Maternal, Antenatal & OB/GYN',
    4
  ),
  (
    '71000000-0000-0000-0000-000000000006',
    'dental',
    'Dental Clinic',
    'Outpatient dental consultation. Queue: Dental.',
    2000,
    'dental',
    'Dental Clinic',
    5
  ),
  (
    '71000000-0000-0000-0000-000000000007',
    'eye',
    'Eye Clinic (Ophthalmology)',
    'Eye clinic consultation. Queue: Ophthalmology.',
    2500,
    'eye',
    'Eye Clinic (Ophthalmology)',
    6
  ),
  (
    '71000000-0000-0000-0000-000000000008',
    'ent',
    'ENT (Ear, Nose & Throat)',
    'Ear, nose, and throat clinic. Queue: ENT.',
    2500,
    'ent',
    'ENT (Ear, Nose & Throat)',
    7
  ),
  (
    '71000000-0000-0000-0000-000000000009',
    'orthopaedics',
    'Orthopaedics & Fracture',
    'Bone, joint, and fracture clinic. Queue: Orthopaedics.',
    3000,
    'orthopaedics',
    'Orthopaedics & Fracture',
    8
  ),
  (
    '71000000-0000-0000-0000-00000000000a',
    'cardiology',
    'Cardiology & Diabetes / Chronic Care',
    'Heart, diabetes, and chronic-care clinic. Queue: Cardiology.',
    3000,
    'cardiology',
    'Cardiology & Diabetes / Chronic Care',
    9
  ),
  (
    '71000000-0000-0000-0000-00000000000b',
    'dermatology',
    'Dermatology (Skin Clinic)',
    'Skin clinic consultation. Queue: Dermatology.',
    2500,
    'dermatology',
    'Dermatology (Skin Clinic)',
    10
  ),
  (
    '71000000-0000-0000-0000-00000000000c',
    'mental-health',
    'Mental Health & Counselling',
    'Mental health and counselling clinic. Queue: Mental health.',
    2500,
    'mental-health',
    'Mental Health & Counselling',
    11
  )
on conflict (code) do update
  set name = excluded.name,
      description = excluded.description,
      amount_ksh = excluded.amount_ksh,
      department_code = excluded.department_code,
      department_name = excluded.department_name,
      sort_order = excluded.sort_order,
      active = true;

notify pgrst, 'reload schema';
