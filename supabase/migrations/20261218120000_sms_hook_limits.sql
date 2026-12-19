-- Phone verification SMS: replay protection and abuse limits for the Send SMS hook (phase 4, launch blocker 4).
--
-- Phone checks stay on Supabase Auth, as on Android: it generates the 6-digit code, expires it and accepts it once
-- (verifyOtp type 'phone_change'), and private.is_verified(user, 'phone') reads auth.users.phone_confirmed_at. What
-- this adds is the gate in front of every SMS: Supabase Auth's Send SMS hook calls the API
-- (POST /api/v1/hooks/send-sms), which checks the hook signature and then asks this function whether to send. It
-- answers 'send' only when:
--   * this webhook id has not been seen before (a replayed or retried delivery answers 'duplicate', never a 2nd SMS);
--   * the destination is an Indian mobile number (+91 and 10 digits starting 6-9): no international or premium-rate
--     destinations, the usual target of SMS pumping;
--   * the account has had fewer than 3 codes in 15 minutes and 8 in 24 hours;
--   * the number has had fewer than 5 codes in 24 hours (from any account);
--   * the whole platform has sent fewer than 300 codes in the last hour (a circuit breaker for pumping attacks).
-- Numbers are never stored in clear: only a salted SHA-256 of the number (the salt is the hook's database secret). That
-- is pseudonymous, not anonymous: with the secret, a number can be found by trying all ~4 billion Indian mobile numbers,
-- and changing the secret resets the per-number counts. After 30 days the function itself clears a row's account id and number hash; the delivery id, outcome and time
-- stay (they hold no personal data and keep replay protection). Nothing is deleted. The function is guarded by the integration secret 'sms_hook', like
-- the other server capabilities; nothing else can read or write the log.
--
-- Rollback: docs/rollback/20261218_sms_hook_limits.rollback.sql.

alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs', 'places', 'discovery', 'verification', 'payouts',
                  'payments', 'job_runner', 'sms_hook'));

create table private.sms_hook_log (
  id bigint generated always as identity primary key,
  webhook_id text not null unique check (char_length(webhook_id) between 1 and 120),
  user_id uuid,
  -- Null once the row is older than 30 days (with user_id): only the delivery id, outcome and time remain.
  phone_hash text check (phone_hash ~ '^[0-9a-f]{64}$'),
  outcome text not null check (outcome in ('send', 'user_limit', 'phone_limit', 'global_limit', 'not_allowed')),
  created_at timestamptz not null default now()
);
create index sms_hook_log_user on private.sms_hook_log (user_id, created_at desc) where user_id is not null;
create index sms_hook_log_phone on private.sms_hook_log (phone_hash, created_at desc) where phone_hash is not null;
create index sms_hook_log_time on private.sms_hook_log (created_at desc);
-- Keep the work per request bounded as the log grows (rows are kept, see above): the 30-day clearing step only visits
-- rows that still hold an account id or number hash, and the platform hourly count only visits sends.
create index sms_hook_log_uncleared on private.sms_hook_log (created_at)
  where user_id is not null or phone_hash is not null;
create index sms_hook_log_sent on private.sms_hook_log (created_at desc) where outcome = 'send';
alter table private.sms_hook_log enable row level security;
revoke all on private.sms_hook_log from public, anon, authenticated;

create function public.sms_hook_admit(p_secret text, p_webhook_id text, p_user uuid, p_phone text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  h text;
  verdict text;
begin
  if not private.integration_secret_ok('sms_hook', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p_webhook_id is null or char_length(p_webhook_id) not between 1 and 120 then
    raise exception 'Invalid webhook id.' using errcode = '22023';
  end if;
  -- One verdict per delivery: a retry or replay of the same webhook id never sends again. A delivery that was sent
  -- answers 'duplicate'; one that was refused gets the same refusal again.
  select l.outcome into verdict from private.sms_hook_log l where l.webhook_id = p_webhook_id;
  if found then
    return case when verdict = 'send' then 'duplicate' else verdict end;
  end if;
  h := encode(sha256(convert_to(p_secret || ':' || coalesce(p_phone, ''), 'UTF8')), 'hex');
  -- Serialise decisions, so parallel requests cannot all pass the limits. One platform-wide lock is enough at these
  -- volumes (a few codes a minute) and makes the per-number, per-account and platform limits exact.
  perform pg_advisory_xact_lock(hashtextextended('sms_hook:admit', 0));
  verdict := case
    when p_phone is null or p_phone !~ '^\+91[6-9][0-9]{9}$' then 'not_allowed'
    when p_user is not null and (select count(*) from private.sms_hook_log l
                                 where l.user_id = p_user and l.outcome = 'send'
                                   and l.created_at > now() - interval '15 minutes') >= 3 then 'user_limit'
    when p_user is not null and (select count(*) from private.sms_hook_log l
                                 where l.user_id = p_user and l.outcome = 'send'
                                   and l.created_at > now() - interval '24 hours') >= 8 then 'user_limit'
    when (select count(*) from private.sms_hook_log l
          where l.phone_hash = h and l.outcome = 'send' and l.created_at > now() - interval '24 hours') >= 5 then 'phone_limit'
    when (select count(*) from private.sms_hook_log l
          where l.outcome = 'send' and l.created_at > now() - interval '1 hour') >= 300 then 'global_limit'
    else 'send'
  end;
  insert into private.sms_hook_log (webhook_id, user_id, phone_hash, outcome) values (p_webhook_id, p_user, h, verdict)
  on conflict (webhook_id) do nothing;
  if not found then
    -- A copy of this delivery decided first, while this one waited for the lock: answer with that copy's verdict.
    select l.outcome into verdict from private.sms_hook_log l where l.webhook_id = p_webhook_id;
    return case when verdict = 'send' then 'duplicate' else verdict end;
  end if;
  update private.sms_hook_log l set user_id = null, phone_hash = null
  where l.created_at < now() - interval '30 days' and (l.user_id is not null or l.phone_hash is not null);
  return verdict;
end;
$$;
revoke execute on function public.sms_hook_admit(text, text, uuid, text) from public;
grant execute on function public.sms_hook_admit(text, text, uuid, text) to anon, authenticated;
