-- Online booking asks the same questions as the booth, plus when the patient
-- will arrive. A booking for someone else inserts a separate chart. It never
-- updates the signed-in patient's name, date of birth, phone, or national ID.

alter table public.visit_payments
  add column if not exists scheduled_visit_at timestamptz;

alter table public.visit_tickets
  add column if not exists scheduled_visit_at timestamptz;

comment on column public.visit_tickets.scheduled_visit_at is
  'When the patient will come for this visit, stored in UTC. Clinic hours are 08:00–17:00 in Nairobi.';

create or replace function public.visit_slot_allowed(p_at timestamptz)
returns boolean
language plpgsql
stable
as $$
declare
  v_local timestamp;
begin
  if p_at is null then
    return true;
  end if;
  v_local := p_at at time zone 'Africa/Nairobi';
  if v_local::date < (now() at time zone 'Africa/Nairobi')::date then
    return false;
  end if;
  if p_at <= now() then
    return false;
  end if;
  if v_local::time < time '08:00' or v_local::time > time '16:30' then
    return false;
  end if;
  if extract(minute from v_local) not in (0, 30) or extract(second from v_local) <> 0 then
    return false;
  end if;
  return true;
end;
$$;

revoke all on function public.visit_slot_allowed(timestamptz) from public, anon, authenticated;

drop function if exists public.begin_visit_checkout(uuid, text, text, text);

create or replace function public.begin_visit_checkout(
  p_tariff_id uuid,
  p_phone text,
  p_national_id text,
  p_checkout_code text default null,
  p_relationship text default 'myself',
  p_treated_name text default null,
  p_treated_dob date default null,
  p_treated_national_id text default null,
  p_scheduled_visit_at timestamptz default null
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
  v_payer uuid;
  v_treated uuid;
  v_user uuid := auth.uid();
  v_tariff public.visit_tariffs%rowtype;
  v_secret text;
  v_payment uuid;
  v_code text := nullif(upper(trim(coalesce(p_checkout_code, ''))), '');
  v_rel text := coalesce(public.normalize_relationship(coalesce(p_relationship, 'myself')), '');
  v_name text;
  v_treated_id text;
  v_payer_phone text;
  v_payer_name text;
  v_payer_dob date;
  v_age integer;
begin
  if v_rel = '' then
    raise exception 'Choose who is being treated' using errcode = '22023';
  end if;
  if not public.visit_slot_allowed(p_scheduled_visit_at) then
    raise exception 'Choose a clinic time from 08:00 to 16:30, today or later' using errcode = '22023';
  end if;

  select * into v_tariff
    from public.visit_tariffs t
   where t.id = p_tariff_id
     and t.active;
  if v_tariff.id is null then
    raise exception 'That visit is not available' using errcode = '22023';
  end if;

  if v_code is not null then
    select c.patient_id into v_payer
      from public.visit_checkout_codes c
     where c.code_hash = extensions.digest(v_code, 'sha256')
       and c.used_at is null
       and c.expires_at > now()
     for update;
    if v_payer is null then
      raise exception 'One-time code is invalid, expired, or already used' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.patients p
      where p.id = v_payer and p.profile_id is not null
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
    select p.id into v_payer
      from public.patients p
     where p.profile_id = v_user;
    if v_payer is null then
      raise exception 'This account is not linked to a hospital record yet. Activate it with the code from reception.'
        using errcode = '42501';
    end if;
  end if;

  if not public.patient_phone_and_id_match(v_payer, p_phone, p_national_id) then
    raise exception 'Phone number or ID number does not match the patient record'
      using errcode = '22023';
  end if;

  select p.full_name, p.dob, p.phone
    into v_payer_name, v_payer_dob, v_payer_phone
    from public.patients p
   where p.id = v_payer;

    perform set_config('gura.settle_payment', 'on', true);
  v_treated := v_payer;
  if v_rel <> 'myself' then
    v_name := public.clean_person_name(p_treated_name);
    v_treated_id := public.normalize_national_id(p_treated_national_id);
    if v_name is null or p_treated_dob is null
       or p_treated_dob > (now() at time zone 'Africa/Nairobi')::date
       or p_treated_dob < date '1900-01-01' then
      raise exception 'Enter the full name and date of birth of the person being treated' using errcode = '22023';
    end if;
    if coalesce(trim(p_treated_national_id), '') <> '' and v_treated_id is null then
      raise exception 'Check the national ID for the person being treated' using errcode = '22023';
    end if;
    v_age := date_part('year', age((now() at time zone 'Africa/Nairobi')::date, p_treated_dob))::integer;
    if v_age >= 18 and v_treated_id is null then
      raise exception 'An adult being treated needs a national ID. It is optional for a child.' using errcode = '22023';
    end if;

    select p.id into v_treated
      from public.patients p
     where p.id is distinct from v_payer
       and p.phone = v_payer_phone
       and p.dob = p_treated_dob
       and lower(regexp_replace(trim(p.full_name), '\s+', ' ', 'g')) = lower(v_name)
     order by p.created_at
     limit 1;

    if v_treated is null then
      insert into public.patients (full_name, dob, phone)
      values (v_name, p_treated_dob, v_payer_phone)
      returning id into v_treated;

      if v_treated_id is not null then
        insert into public.patient_identity_verifications (patient_id, national_id_hash, updated_by)
        values (
          v_treated,
          extensions.crypt(v_treated_id, extensions.gen_salt('bf', 12)),
          v_user
        );
      end if;
    end if;

    if not exists (
      select 1 from public.patient_guardians g
       where g.patient_id = v_treated
         and g.relationship = v_rel
         and g.phone = v_payer_phone
    ) then
      insert into public.patient_guardians (patient_id, relationship, phone, national_id_hash)
      values (v_treated, v_rel, v_payer_phone, null);
    end if;
  end if;

  if v_code is not null then
    update public.visit_checkout_codes
       set used_at = now()
     where code_hash = extensions.digest(v_code, 'sha256')
       and used_at is null;
  end if;

  v_secret := encode(extensions.gen_random_bytes(32), 'hex');

  insert into public.visit_payments (
    patient_id, tariff_id, amount_ksh, provider, status, client_secret_hash, checkout_by,
    channel, relationship, scheduled_visit_at
  ) values (
    v_treated,
    v_tariff.id,
    v_tariff.amount_ksh,
    'test',
    'pending',
    extensions.digest(v_secret, 'sha256'),
    v_user,
    'online',
    v_rel,
    p_scheduled_visit_at
  )
  returning id into v_payment;

  if (select p.full_name from public.patients p where p.id = v_payer) is distinct from v_payer_name
     or (select p.dob from public.patients p where p.id = v_payer) is distinct from v_payer_dob
     or (select p.phone from public.patients p where p.id = v_payer) is distinct from v_payer_phone then
    raise exception 'The payer chart cannot be changed by a booking' using errcode = '55000';
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (
    v_user,
    'visit.payment_started',
    'visit_payments',
    v_payment,
    'Visit checkout started for ' || v_rel || '. National ID omitted.'
  );

  payment_id := v_payment;
  client_secret := v_secret;
  amount_ksh := v_tariff.amount_ksh;
  tariff_name := v_tariff.name;
  return next;
end;
$$;

revoke all on function public.begin_visit_checkout(uuid, text, text, text, text, text, date, text, timestamptz) from public;
grant execute on function public.begin_visit_checkout(uuid, text, text, text, text, text, date, text, timestamptz) to anon, authenticated;

-- Reissue the ticket with the booked time. The return shape gains one column.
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
  dependent boolean,
  scheduled_visit_at timestamptz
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
  v_scheduled timestamptz;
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
  v_scheduled := v_payment.scheduled_visit_at;

  select p.full_name, p.phone, p.profile_id is not null
    into v_patient_name, v_phone, v_activated
    from public.patients p
   where p.id = v_payment.patient_id;

  if v_payment.status = 'succeeded' then
    select tk.id, tk.public_code, tk.issued_at, tk.status, tk.channel, tk.relationship, tk.dependent, tk.scheduled_visit_at
      into v_ticket, v_code, v_issued, v_status, v_channel, v_relationship, v_dependent, v_scheduled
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
        v_ticket, v_payment.patient_id, v_payment.tariff_id, coalesce(v_tariff.department_code, v_tariff.code, 'general-consultation'),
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
    scheduled_visit_at := v_scheduled;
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
        public_code, patient_id, payment_id, tariff_id, status, channel, relationship, booth_device_id, dependent, scheduled_visit_at
      ) values (
        v_code, v_payment.patient_id, v_payment.id, v_payment.tariff_id, 'waiting',
        v_channel, v_relationship, v_payment.booth_device_id, v_dependent, v_scheduled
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
    coalesce(v_tariff.department_code, v_tariff.code, 'general-consultation'),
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
  scheduled_visit_at := v_scheduled;
  return next;
end;
$$;

revoke all on function public.settle_visit_payment(uuid, text, text) from public, anon, authenticated;
grant execute on function public.settle_visit_payment(uuid, text, text) to service_role;

drop function if exists public.list_paid_ticket_queue(text);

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
  issued_at timestamptz,
  scheduled_visit_at timestamptz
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
    t.issued_at,
    t.scheduled_visit_at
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

revoke all on function public.list_paid_ticket_queue(text) from public, anon;
grant execute on function public.list_paid_ticket_queue(text) to authenticated;
