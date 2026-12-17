-- The shared audit trigger must not read report columns when another table changes.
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
  if tg_table_name = 'patient_reports' then
    if tg_op = 'UPDATE'
       and new.approved_by_doctor is true
       and old.approved_by_doctor is distinct from true then
      v_action := 'report.approve';
    else
      v_action := 'report.save';
    end if;
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, detail)
  values (auth.uid(), v_action, tg_table_name, v_id, 'Recorded by the database');

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

-- Patient sign-in codes and lockouts. Clients cannot read or write these tables.
-- The server (service role) issues codes, checks them, and rate-limits requests.
-- A signed-in user cannot change their password through GoTrue unless a
-- security-definer function has verified the current password. Seed and
-- maintenance run as the database owner and are not blocked.

create table public.patient_auth_attempts (
  subject text primary key,
  requests integer not null default 0,
  window_started_at timestamptz not null default now(),
  failures integer not null default 0,
  locked_until timestamptz
);

create table public.patient_sign_in_codes (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  code_hash bytea not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  attempts integer not null default 0,
  locked boolean not null default false,
  created_at timestamptz not null default now()
);

create index patient_sign_in_codes_phone_idx
  on public.patient_sign_in_codes (phone, created_at desc);

create table public.simulator_sms_outbox (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  body text not null,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);

alter table public.patient_auth_attempts enable row level security;
alter table public.patient_sign_in_codes enable row level security;
alter table public.simulator_sms_outbox enable row level security;

revoke all on public.patient_auth_attempts from public, anon, authenticated;
revoke all on public.patient_sign_in_codes from public, anon, authenticated;
revoke all on public.simulator_sms_outbox from public, anon, authenticated;

create or replace function public.consume_auth_rate(
  p_subject text,
  p_limit integer,
  p_window interval
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_requests integer;
begin
  insert into public.patient_auth_attempts (subject, requests, window_started_at)
  values (p_subject, 1, now())
  on conflict (subject) do update
    set requests = case
          when public.patient_auth_attempts.window_started_at < now() - p_window then 1
          else public.patient_auth_attempts.requests + 1
        end,
        window_started_at = case
          when public.patient_auth_attempts.window_started_at < now() - p_window then now()
          else public.patient_auth_attempts.window_started_at
        end
  returning requests into v_requests;
  return v_requests <= p_limit;
end;
$$;

create or replace function public.password_is_locked(p_subject text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.patient_auth_attempts
    where subject = p_subject
      and locked_until is not null
      and locked_until > now()
  );
$$;

create or replace function public.record_password_failure(p_subject text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_failures integer;
begin
  insert into public.patient_auth_attempts (subject, failures)
  values (p_subject, 1)
  on conflict (subject) do update
    set failures = case
          when public.patient_auth_attempts.locked_until is not null
           and public.patient_auth_attempts.locked_until > now()
            then public.patient_auth_attempts.failures
          else public.patient_auth_attempts.failures + 1
        end
  returning failures into v_failures;

  if v_failures >= 5 then
    update public.patient_auth_attempts
       set failures = 0,
           locked_until = now() + interval '15 minutes'
     where subject = p_subject;
  end if;
end;
$$;

create or replace function public.clear_password_failures(p_subject text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.patient_auth_attempts (subject, failures, locked_until)
  values (p_subject, 0, null)
  on conflict (subject) do update
    set failures = 0,
        locked_until = null;
end;
$$;

create or replace function public.issue_sign_in_code(p_phone text, p_code_hash bytea)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.patient_sign_in_codes
     set used_at = now()
   where phone = p_phone
     and used_at is null;

  insert into public.patient_sign_in_codes (phone, code_hash, expires_at)
  values (p_phone, p_code_hash, now() + interval '5 minutes');
end;
$$;

-- One result for every failure: missing, expired, reused, wrong, or locked.
create or replace function public.check_sign_in_code(p_phone text, p_code_hash bytea)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.patient_sign_in_codes%rowtype;
  v_locked boolean;
begin
  select * into v_row
    from public.patient_sign_in_codes
   where phone = p_phone
     and used_at is null
     and locked is false
     and expires_at > now()
   order by created_at desc
   limit 1
   for update;

  if v_row.id is null then
    return 'invalid';
  end if;

  if v_row.attempts >= 5 or v_row.code_hash is distinct from p_code_hash then
    update public.patient_sign_in_codes
       set attempts = attempts + 1,
           locked = (attempts + 1 >= 5)
     where id = v_row.id
     returning locked into v_locked;
    if v_locked then
      insert into public.patient_auth_attempts (subject, locked_until)
      values ('code:' || p_phone, now() + interval '15 minutes')
      on conflict (subject) do update
        set locked_until = now() + interval '15 minutes';
    end if;
    return 'invalid';
  end if;

  update public.patient_sign_in_codes
     set used_at = now()
   where id = v_row.id;
  return 'ok';
end;
$$;

revoke all on function public.consume_auth_rate(text, integer, interval) from public, anon, authenticated;
revoke all on function public.password_is_locked(text) from public, anon, authenticated;
revoke all on function public.record_password_failure(text) from public, anon, authenticated;
revoke all on function public.clear_password_failures(text) from public, anon, authenticated;
revoke all on function public.issue_sign_in_code(text, bytea) from public, anon, authenticated;
revoke all on function public.check_sign_in_code(text, bytea) from public, anon, authenticated;

grant execute on function public.consume_auth_rate(text, integer, interval) to service_role;
grant execute on function public.password_is_locked(text) to service_role;
grant execute on function public.record_password_failure(text) to service_role;
grant execute on function public.clear_password_failures(text) to service_role;
grant execute on function public.issue_sign_in_code(text, bytea) to service_role;
grant execute on function public.check_sign_in_code(text, bytea) to service_role;

create or replace function public.prevent_direct_auth_secret_change()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;
  if new.encrypted_password is distinct from old.encrypted_password then
    raise exception 'Changing a password requires the current password' using errcode = '42501';
  end if;
  if new.phone is distinct from old.phone then
    raise exception 'Changing a phone number requires staff or the current password' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_direct_auth_secret_change on auth.users;
create trigger prevent_direct_auth_secret_change
  before update on auth.users
  for each row execute function public.prevent_direct_auth_secret_change();

create or replace function public.change_my_password(p_current text, p_new text)
returns void
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_hash text;
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if coalesce(length(p_new), 0) < 8 then
    raise exception 'Password must be at least 8 characters' using errcode = '22023';
  end if;
  select encrypted_password into v_hash from auth.users where id = auth.uid();
  if v_hash is null or extensions.crypt(p_current, v_hash) is distinct from v_hash then
    raise exception 'Current password is incorrect' using errcode = '42501';
  end if;
  update auth.users
     set encrypted_password = extensions.crypt(p_new, extensions.gen_salt('bf'))
   where id = auth.uid();
end;
$$;

revoke all on function public.change_my_password(text, text) from public, anon;
grant execute on function public.change_my_password(text, text) to authenticated;

notify pgrst, 'reload schema';
