-- Companion withdrawals (RENTMATE_WEB_REMAINING_WORK.md §3.2; F-10, F-11): automated processing with live payouts
-- locked off.
--
--   request    a companion reserves earnings (available -> reserved); customers have no earnings, so never qualify;
--   approve    a second person (admin, never the companion) approves each payout (maker-checker);
--   process    the API worker claims approved payouts (skip locked, lease), submits them to the payout provider with
--              the payout id as the provider's idempotency key, and retries transient failures with backoff;
--   settle     the provider's signed webhook marks a payout paid (reserved -> paid out) or failed (reserved ->
--              available). Each event is stored once; an event that contradicts the payout is flagged for review.
--
-- Locked off: payout_settings.live_enabled (constraint) and the provider is 'sandbox' only, so no real money moves.
-- financial_flags.withdrawals and creator_payouts stay locked off as well. A payout also needs a conversion rate that
-- a super admin records with a business approval reference: no rate is invented here.
-- Eligibility always requires a verified government ID (18+), the Premium rule when it is on, an approved companion
-- profile, no suspension and a payout account verified by the provider (PAN and bank). Recent earnings (hold_days)
-- are not withdrawable yet, so a late dispute can still be reversed before the money leaves.

create table public.payout_settings (
  id smallint primary key default 1 check (id = 1),
  sandbox_enabled boolean not null default false,
  live_enabled boolean not null default false,
  provider text not null default 'sandbox' check (provider in ('sandbox')),
  paise_per_token int check (paise_per_token is null or paise_per_token between 1 and 100000),
  rate_approval text check (rate_approval is null or char_length(btrim(rate_approval)) between 5 and 300),
  min_withdrawal_tokens int not null default 1000 check (min_withdrawal_tokens between 1 and 10000000),
  hold_days int not null default 7 check (hold_days between 0 and 90),
  max_attempts int not null default 5 check (max_attempts between 1 and 20),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  -- Real payouts need the founder's written approval, a payout provider, a tax review and store/legal sign-off.
  constraint live_payouts_off check (not live_enabled),
  constraint rate_needs_approval check (paise_per_token is null or rate_approval is not null)
);
insert into public.payout_settings (id) values (1);
alter table public.payout_settings enable row level security;
revoke all on public.payout_settings from public, anon, authenticated;

-- What the payout provider verified (PAN and bank). Only the provider's reference and the last 4 digits are kept.
create table private.payout_accounts (
  creator_id uuid primary key references public.profiles (id) on delete cascade,
  provider text not null check (provider in ('sandbox')),
  beneficiary_ref text not null unique check (char_length(beneficiary_ref) between 3 and 120),
  account_last4 text check (account_last4 ~ '^[0-9]{4}$'),
  status text not null check (status in ('pending', 'verified', 'failed', 'revoked')),
  verified_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint verified_has_time check (status <> 'verified' or verified_at is not null)
);
revoke all on private.payout_accounts from public, anon, authenticated;

create table public.withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null,
  tokens bigint not null check (tokens > 0),
  -- Snapshot of the approved rate at request time.
  paise_per_token int not null check (paise_per_token > 0),
  amount_paise bigint not null check (amount_paise > 0),
  beneficiary_ref text not null,
  status text not null default 'requested' check (status in ('requested', 'approved', 'processing', 'submitted',
                                                             'paid', 'failed', 'rejected', 'cancelled', 'needs_review')),
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 160),
  -- Where the reserved earnings are: still held, released back to available, or paid out.
  reservation text not null default 'held' check (reservation in ('held', 'released', 'paid')),
  attempts int not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz,
  lease_until timestamptz,
  provider_ref text unique check (provider_ref is null or char_length(provider_ref) between 3 and 120),
  failure_reason text check (failure_reason is null or char_length(failure_reason) <= 300),
  decided_by uuid,
  decided_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint amount_matches check (amount_paise = tokens * paise_per_token),
  constraint maker_checker check (decided_by is null or decided_by <> creator_id),
  constraint status_matches_reservation check (
    (status in ('requested', 'approved', 'processing', 'submitted') and reservation = 'held')
    or (status = 'paid' and reservation = 'paid')
    or (status in ('failed', 'rejected', 'cancelled') and reservation = 'released')
    or status = 'needs_review')
);
create index withdrawal_requests_queue on public.withdrawal_requests (next_attempt_at)
  where status in ('approved', 'processing');
create index withdrawal_requests_creator on public.withdrawal_requests (creator_id, created_at desc);
-- At most one open withdrawal per companion.
create unique index withdrawal_requests_one_open on public.withdrawal_requests (creator_id)
  where status in ('requested', 'approved', 'processing', 'submitted', 'needs_review');

create table public.withdrawal_events (
  id bigint generated always as identity primary key,
  withdrawal_id uuid not null references public.withdrawal_requests (id),
  event text not null check (event in ('requested', 'approved', 'rejected', 'cancelled', 'claimed', 'submitted',
                                       'retry', 'paid', 'failed', 'needs_review', 'released')),
  detail text check (detail is null or char_length(detail) <= 300),
  actor uuid,
  created_at timestamptz not null default now()
);
create trigger append_only before update or delete on public.withdrawal_events
  for each row execute function private.accounting_append_only();

-- Provider webhook events, stored once (duplicate deliveries change nothing).
create table private.payout_webhook_events (
  event_id text primary key check (char_length(event_id) between 8 and 200),
  kind text not null check (kind in ('payout', 'beneficiary')),
  reference text not null,
  status text not null,
  outcome text not null,
  received_at timestamptz not null default now()
);
revoke all on private.payout_webhook_events from public, anon, authenticated;

alter table public.withdrawal_requests enable row level security;
alter table public.withdrawal_events enable row level security;
revoke all on public.withdrawal_requests, public.withdrawal_events from public, anon, authenticated;
grant select (id, creator_id, tokens, paise_per_token, amount_paise, status, failure_reason, created_at, paid_at)
  on public.withdrawal_requests to authenticated;
create policy own_withdrawals on public.withdrawal_requests for select to authenticated
  using (creator_id = (select auth.uid()));

create function private.withdrawal_event(p_id uuid, p_event text, p_detail text, p_actor uuid default null)
returns void language sql security definer set search_path = ''
as $$
  insert into public.withdrawal_events (withdrawal_id, event, detail, actor) values (p_id, p_event, left(p_detail, 300), p_actor);
$$;
revoke execute on function private.withdrawal_event(uuid, text, text, uuid) from public, anon, authenticated;

-- Earnings that are old enough to withdraw: available minus what was earned within the hold window.
create function private.withdrawable_tokens(p_creator uuid)
returns bigint language sql stable security definer set search_path = ''
as $$
  select greatest(coalesce(a.available, 0) - coalesce((
           select sum(l.available_delta) from public.creator_earnings_ledger l
           where l.creator_id = p_creator and l.reason in ('booking_earning', 'gift_earning')
             and l.created_at > now() - make_interval(days => s.hold_days)), 0), 0)::bigint
  from public.payout_settings s
  left join public.creator_earnings_accounts a on a.creator_id = p_creator
  where s.id = 1;
$$;
revoke execute on function private.withdrawable_tokens(uuid) from public, anon, authenticated;

-- Why this person cannot withdraw now (empty when they can).
create function private.withdrawal_blockers(p_creator uuid)
returns text[] language sql stable security definer set search_path = ''
as $$
  select array_remove(array[
    case when not s.sandbox_enabled then 'withdrawals_off' end,
    case when s.sandbox_enabled and not exists (select 1 from public.profiles p where p.id = p_creator and p.is_tester)
         then 'testers_only' end,
    case when s.paise_per_token is null then 'no_rate' end,
    case when not exists (select 1 from public.companion_profiles c where c.user_id = p_creator and c.status = 'approved')
         then 'not_companion' end,
    case when not private.is_verified(p_creator, 'government_id') then 'kyc' end,
    case when not private.companion_premium_ok(p_creator) then 'premium' end,
    case when private.is_suspended(p_creator) then 'suspended' end,
    case when not exists (select 1 from private.payout_accounts pa where pa.creator_id = p_creator and pa.status = 'verified')
         then 'payout_account' end,
    case when exists (select 1 from public.withdrawal_requests w where w.creator_id = p_creator
                      and w.status in ('requested', 'approved', 'processing', 'submitted', 'needs_review'))
         then 'open_request' end
  ], null)
  from public.payout_settings s where s.id = 1;
$$;
revoke execute on function private.withdrawal_blockers(uuid) from public, anon, authenticated;

-- Releases a reservation back to available earnings (failed, rejected, cancelled). Once per withdrawal.
create function private.release_withdrawal(w public.withdrawal_requests, p_status text, p_reason text, p_actor uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.earnings_post(w.creator_id, w.tokens, -w.tokens, 0, 'withdrawal_release', 'withdrawal', w.id::text,
                                'withdrawal_release:' || w.id, p_actor);
  update public.withdrawal_requests
     set status = p_status, reservation = 'released', failure_reason = left(p_reason, 300), lease_until = null,
         next_attempt_at = null, updated_at = now()
   where id = w.id;
  perform private.withdrawal_event(w.id, 'released', p_reason, p_actor);
  perform private.notify(w.creator_id, 'withdrawal_updated', 'Withdrawal not completed',
    'Your earnings are available again.', null);
end;
$$;
revoke execute on function private.release_withdrawal(public.withdrawal_requests, text, text, uuid)
  from public, anon, authenticated;

-- ---------- Companion actions ----------
create function public.my_withdrawal_status()
returns table (withdrawable bigint, min_tokens int, paise_per_token int, blockers text[])
language sql stable security definer set search_path = ''
as $$
  select private.withdrawable_tokens(x.u), s.min_withdrawal_tokens, s.paise_per_token, private.withdrawal_blockers(x.u)
  from (select (select auth.uid()) as u) x, public.payout_settings s
  where x.u is not null and s.id = 1;
$$;
revoke execute on function public.my_withdrawal_status() from public, anon;
grant execute on function public.my_withdrawal_status() to authenticated;

create function public.request_withdrawal(p_tokens bigint, p_idem text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  s public.payout_settings;
  prior public.withdrawal_requests;
  b text[];
  acct private.payout_accounts;
  wid uuid := gen_random_uuid();
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if char_length(coalesce(p_idem, '')) not between 8 and 160 then
    raise exception 'Missing request key.' using errcode = '22023';
  end if;
  select * into prior from public.withdrawal_requests where idempotency_key = 'withdrawal:' || me || ':' || p_idem;
  if prior.id is not null then
    if prior.creator_id <> me or prior.tokens <> p_tokens then
      raise exception 'This request key was already used for a different withdrawal.' using errcode = '23505';
    end if;
    return prior.id;
  end if;
  -- Lock the earnings account first, so two requests cannot both pass the checks.
  insert into public.creator_earnings_accounts (creator_id) values (me) on conflict (creator_id) do nothing;
  perform 1 from public.creator_earnings_accounts a where a.creator_id = me for update;
  b := private.withdrawal_blockers(me);
  if cardinality(b) > 0 then
    raise exception '%', case b[1]
        when 'withdrawals_off' then 'Withdrawals are not available yet.'
        when 'testers_only' then 'Withdrawals are in testing and only work for test accounts.'
        when 'no_rate' then 'Withdrawals are not available yet.'
        when 'not_companion' then 'Only approved companions can withdraw earnings.'
        when 'kyc' then 'Verify your government ID before withdrawing.'
        when 'premium' then 'An active Premium membership is required to withdraw.'
        when 'suspended' then 'Withdrawals are not available for this account.'
        when 'payout_account' then 'Add and verify a bank account before withdrawing.'
        else 'You already have a withdrawal in progress.' end
      using errcode = 'P0001', detail = 'withdrawal:' || array_to_string(b, ',');
  end if;
  select * into s from public.payout_settings where id = 1;
  if p_tokens is null or p_tokens < s.min_withdrawal_tokens then
    raise exception 'The minimum withdrawal is % tokens.', s.min_withdrawal_tokens using errcode = 'P0001';
  end if;
  if p_tokens > private.withdrawable_tokens(me) then
    raise exception 'You can withdraw up to % tokens now (recent earnings become available after % days).',
      private.withdrawable_tokens(me), s.hold_days using errcode = 'P0001';
  end if;
  select * into acct from private.payout_accounts where creator_id = me;
  insert into public.withdrawal_requests (id, creator_id, tokens, paise_per_token, amount_paise, beneficiary_ref,
                                          idempotency_key)
  values (wid, me, p_tokens, s.paise_per_token, p_tokens * s.paise_per_token, acct.beneficiary_ref,
          'withdrawal:' || me || ':' || p_idem);
  perform private.earnings_post(me, -p_tokens, p_tokens, 0, 'withdrawal_reserve', 'withdrawal', wid::text,
                                'withdrawal_reserve:' || wid, me);
  perform private.withdrawal_event(wid, 'requested', null, me);
  return wid;
end;
$$;
revoke execute on function public.request_withdrawal(bigint, text) from public, anon;
grant execute on function public.request_withdrawal(bigint, text) to authenticated;

create function public.cancel_withdrawal(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  w public.withdrawal_requests;
begin
  select * into w from public.withdrawal_requests where id = p_id and creator_id = (select auth.uid()) for update;
  if w.id is null then raise exception 'Withdrawal not found.' using errcode = 'P0001'; end if;
  if w.status not in ('requested', 'approved') then
    raise exception 'This withdrawal is already being processed and cannot be cancelled.' using errcode = 'P0001';
  end if;
  perform private.release_withdrawal(w, 'cancelled', 'Cancelled by the companion', (select auth.uid()));
end;
$$;
revoke execute on function public.cancel_withdrawal(uuid) from public, anon;
grant execute on function public.cancel_withdrawal(uuid) to authenticated;

-- ---------- Admin ----------
create function public.admin_decide_withdrawal(p_id uuid, p_approve boolean, p_note text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  w public.withdrawal_requests;
begin
  perform private.require_role('admin');
  if char_length(coalesce(btrim(p_note), '')) < 5 then
    raise exception 'Record a reason (at least 5 characters).' using errcode = '22023';
  end if;
  select * into w from public.withdrawal_requests where id = p_id for update;
  if w.id is null or w.status <> 'requested' then
    raise exception 'Only a requested withdrawal can be decided.' using errcode = 'P0001';
  end if;
  if w.creator_id = (select auth.uid()) then
    raise exception 'You cannot approve your own withdrawal.' using errcode = '42501';
  end if;
  if p_approve then
    -- Checked again at approval: eligibility may have changed since the request.
    if cardinality(array_remove(private.withdrawal_blockers(w.creator_id), 'open_request')) > 0 then
      raise exception 'This companion is not eligible any more (%).',
        array_to_string(array_remove(private.withdrawal_blockers(w.creator_id), 'open_request'), ', ')
        using errcode = 'P0001';
    end if;
    update public.withdrawal_requests
       set status = 'approved', decided_by = (select auth.uid()), decided_at = now(), next_attempt_at = now(),
           updated_at = now()
     where id = p_id;
    perform private.withdrawal_event(p_id, 'approved', p_note, (select auth.uid()));
  else
    update public.withdrawal_requests set decided_by = (select auth.uid()), decided_at = now() where id = p_id;
    select * into w from public.withdrawal_requests where id = p_id;
    perform private.release_withdrawal(w, 'rejected', p_note, (select auth.uid()));
    perform private.withdrawal_event(p_id, 'rejected', p_note, (select auth.uid()));
  end if;
  perform private.log_action(case when p_approve then 'withdrawal_approved' else 'withdrawal_rejected' end,
    'withdrawal', p_id::text, p_note, jsonb_build_object('tokens', w.tokens, 'amount_paise', w.amount_paise));
end;
$$;
revoke execute on function public.admin_decide_withdrawal(uuid, boolean, text) from public, anon;
grant execute on function public.admin_decide_withdrawal(uuid, boolean, text) to authenticated;

create function public.admin_list_withdrawals(p_status text default null)
returns table (id uuid, creator_id uuid, display_name text, tokens bigint, amount_paise bigint, status text,
               attempts int, failure_reason text, provider_ref text, created_at timestamptz, decided_at timestamptz,
               paid_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query
  select w.id, w.creator_id, p.display_name, w.tokens, w.amount_paise, w.status, w.attempts, w.failure_reason,
         w.provider_ref, w.created_at, w.decided_at, w.paid_at
  from public.withdrawal_requests w left join public.profiles p on p.id = w.creator_id
  where p_status is null or w.status = p_status
  order by w.created_at desc limit 500;
end;
$$;
revoke execute on function public.admin_list_withdrawals(text) from public, anon;
grant execute on function public.admin_list_withdrawals(text) to authenticated;

create function public.admin_payout_settings()
returns table (sandbox_enabled boolean, live_enabled boolean, provider text, paise_per_token int, rate_approval text,
               min_withdrawal_tokens int, hold_days int, max_attempts int)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query select s.sandbox_enabled, s.live_enabled, s.provider, s.paise_per_token, s.rate_approval,
                      s.min_withdrawal_tokens, s.hold_days, s.max_attempts
               from public.payout_settings s where s.id = 1;
end;
$$;
revoke execute on function public.admin_payout_settings() from public, anon;
grant execute on function public.admin_payout_settings() to authenticated;

create function public.admin_set_payout_sandbox(p_enabled boolean, p_min_tokens int default null,
                                                p_hold_days int default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_role('admin');
  update public.payout_settings
     set sandbox_enabled = p_enabled, min_withdrawal_tokens = coalesce(p_min_tokens, min_withdrawal_tokens),
         hold_days = coalesce(p_hold_days, hold_days), updated_by = (select auth.uid()), updated_at = now()
   where id = 1;
  perform private.log_action(case when p_enabled then 'payout_sandbox_on' else 'payout_sandbox_off' end,
    'settings', 'payouts', null, jsonb_build_object('min_tokens', p_min_tokens, 'hold_days', p_hold_days));
end;
$$;
revoke execute on function public.admin_set_payout_sandbox(boolean, int, int) from public, anon;
grant execute on function public.admin_set_payout_sandbox(boolean, int, int) to authenticated;

-- The token-to-paise rate is a business decision: super admin only, with the approval reference recorded.
create function public.admin_set_payout_rate(p_paise_per_token int, p_approval text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_role('super_admin');
  if p_paise_per_token is not null and char_length(coalesce(btrim(p_approval), '')) < 5 then
    raise exception 'Record the business approval reference for this rate.' using errcode = '22023';
  end if;
  update public.payout_settings
     set paise_per_token = p_paise_per_token, rate_approval = case when p_paise_per_token is null then null else btrim(p_approval) end,
         updated_by = (select auth.uid()), updated_at = now()
   where id = 1;
  perform private.log_action('payout_rate_set', 'settings', 'payouts', coalesce(p_approval, 'rate cleared'),
    jsonb_build_object('paise_per_token', p_paise_per_token));
end;
$$;
revoke execute on function public.admin_set_payout_rate(int, text) from public, anon;
grant execute on function public.admin_set_payout_rate(int, text) to authenticated;

-- ---------- Worker (API, 'payouts' integration secret) ----------
-- Claims payouts that are due: approved ones, retries whose time has come, and processing ones whose lease ran out
-- before the provider accepted them (a crashed worker). The provider deduplicates on the payout id, so a
-- re-claimed payout is never paid twice.
create function public.payouts_claim(p_secret text, p_limit int default 20)
returns table (id uuid, amount_paise bigint, beneficiary_ref text, idempotency_key text, attempt int)
language plpgsql security definer set search_path = ''
as $$
declare
  w record;
begin
  if not private.integration_secret_ok('payouts', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if not (select s.sandbox_enabled and not s.live_enabled from public.payout_settings s where s.id = 1) then
    return;  -- nothing is processed unless the sandbox is on (live is locked off)
  end if;
  for w in
    select r.* from public.withdrawal_requests r
    where (r.status = 'approved' and r.next_attempt_at <= now())
       or (r.status = 'processing' and r.lease_until < now() and r.provider_ref is null)
    order by r.next_attempt_at nulls last
    limit least(greatest(coalesce(p_limit, 20), 1), 100)
    for update skip locked
  loop
    update public.withdrawal_requests
       set status = 'processing', attempts = w.attempts + 1, lease_until = now() + interval '10 minutes',
           updated_at = now()
     where withdrawal_requests.id = w.id;
    perform private.withdrawal_event(w.id, 'claimed', 'attempt ' || (w.attempts + 1));
    id := w.id;
    amount_paise := w.amount_paise;
    beneficiary_ref := w.beneficiary_ref;
    idempotency_key := 'payout:' || w.id;
    attempt := w.attempts + 1;
    return next;
  end loop;
end;
$$;
revoke execute on function public.payouts_claim(text, int) from public;
grant execute on function public.payouts_claim(text, int) to anon, authenticated;

create function public.payouts_mark_submitted(p_secret text, p_id uuid, p_provider_ref text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  w public.withdrawal_requests;
begin
  if not private.integration_secret_ok('payouts', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into w from public.withdrawal_requests where id = p_id for update;
  if w.id is null then raise exception 'Withdrawal not found.' using errcode = 'P0001'; end if;
  if w.status = 'submitted' and w.provider_ref = p_provider_ref then return; end if;  -- replay
  if w.status <> 'processing' then
    raise exception 'This withdrawal is not being processed.' using errcode = 'P0001';
  end if;
  update public.withdrawal_requests
     set status = 'submitted', provider_ref = p_provider_ref, lease_until = null, updated_at = now()
   where id = p_id;
  perform private.withdrawal_event(p_id, 'submitted', p_provider_ref);
end;
$$;
revoke execute on function public.payouts_mark_submitted(text, uuid, text) from public;
grant execute on function public.payouts_mark_submitted(text, uuid, text) to anon, authenticated;

-- A transient failure before the provider accepted the payout: try again later with backoff, or give up after
-- max_attempts and release the reservation.
create function public.payouts_mark_retry(p_secret text, p_id uuid, p_reason text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  w public.withdrawal_requests;
  s public.payout_settings;
begin
  if not private.integration_secret_ok('payouts', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into s from public.payout_settings where id = 1;
  select * into w from public.withdrawal_requests where id = p_id for update;
  if w.id is null or w.status <> 'processing' then
    raise exception 'This withdrawal is not being processed.' using errcode = 'P0001';
  end if;
  if w.attempts >= s.max_attempts then
    perform private.withdrawal_event(p_id, 'failed', 'Gave up after ' || w.attempts || ' attempts: ' || coalesce(p_reason, ''));
    perform private.release_withdrawal(w, 'failed', 'The payout could not be sent: ' || coalesce(p_reason, 'unknown'), null);
    return 'failed';
  end if;
  update public.withdrawal_requests
     set status = 'approved', lease_until = null, failure_reason = left(p_reason, 300),
         next_attempt_at = now() + make_interval(mins => (2 ^ least(w.attempts, 10))::int), updated_at = now()
   where id = p_id;
  perform private.withdrawal_event(p_id, 'retry', p_reason);
  return 'retry';
end;
$$;
revoke execute on function public.payouts_mark_retry(text, uuid, text) from public;
grant execute on function public.payouts_mark_retry(text, uuid, text) to anon, authenticated;

-- Signed provider webhooks (verified by the API). Payout results settle or release the reservation; beneficiary
-- results record a verified payout account. Each event id once; contradictions go to review.
create function public.payouts_record_event(p_secret text, p_event text, p_kind text, p_reference text, p_status text,
                                            p_reason text default null, p_creator uuid default null,
                                            p_last4 text default null)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  w public.withdrawal_requests;
  outcome text;
begin
  if not private.integration_secret_ok('payouts', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if exists (select 1 from private.payout_webhook_events e where e.event_id = p_event) then
    return 'duplicate';
  end if;
  if p_kind = 'beneficiary' then
    if p_creator is null or p_status not in ('verified', 'failed', 'revoked', 'pending') then
      raise exception 'Invalid beneficiary event.' using errcode = '22023';
    end if;
    insert into private.payout_accounts as a (creator_id, provider, beneficiary_ref, account_last4, status, verified_at)
    values (p_creator, 'sandbox', p_reference, p_last4, p_status, case when p_status = 'verified' then now() end)
    on conflict (creator_id) do update
      set beneficiary_ref = excluded.beneficiary_ref, account_last4 = coalesce(excluded.account_last4, a.account_last4),
          status = excluded.status, verified_at = case when excluded.status = 'verified' then now() else a.verified_at end,
          updated_at = now();
    outcome := 'beneficiary_' || p_status;
  elsif p_kind = 'payout' then
    select * into w from public.withdrawal_requests where provider_ref = p_reference for update;
    if w.id is null then
      outcome := 'unknown_payout';
    elsif p_status = 'paid' and w.status = 'submitted' then
      perform private.earnings_post(w.creator_id, 0, -w.tokens, w.tokens, 'withdrawal_paid', 'withdrawal', w.id::text,
                                    'withdrawal_paid:' || w.id);
      update public.withdrawal_requests set status = 'paid', reservation = 'paid', paid_at = now(), updated_at = now()
      where id = w.id;
      perform private.withdrawal_event(w.id, 'paid', p_reference);
      perform private.notify(w.creator_id, 'withdrawal_updated', 'Withdrawal paid', 'Your withdrawal was sent.', null);
      outcome := 'paid';
    elsif p_status = 'failed' and w.status = 'submitted' then
      perform private.withdrawal_event(w.id, 'failed', p_reason);
      perform private.release_withdrawal(w, 'failed', coalesce(p_reason, 'The bank returned the payout.'), null);
      outcome := 'failed';
    elsif (p_status = 'paid' and w.status = 'paid') or (p_status = 'failed' and w.status = 'failed') then
      outcome := 'already_' || w.status;
    else
      -- e.g. "paid" after the payout was released, or "reversed" after payment: a person must look at it.
      update public.withdrawal_requests set status = 'needs_review', failure_reason = left('Provider said ' || p_status
        || ' while the payout was ' || w.status, 300), updated_at = now() where id = w.id;
      perform private.withdrawal_event(w.id, 'needs_review', 'Provider said ' || p_status || ' while ' || w.status);
      outcome := 'needs_review';
    end if;
  else
    raise exception 'Unknown event kind.' using errcode = '22023';
  end if;
  insert into private.payout_webhook_events (event_id, kind, reference, status, outcome)
  values (p_event, p_kind, p_reference, p_status, outcome);
  return outcome;
end;
$$;
revoke execute on function public.payouts_record_event(text, text, text, text, text, text, uuid, text) from public;
grant execute on function public.payouts_record_event(text, text, text, text, text, text, uuid, text) to anon, authenticated;

-- A person resolves a payout the provider contradicted: 'paid' (the money left) or 'released' (it did not).
create function public.admin_resolve_withdrawal(p_id uuid, p_resolution text, p_note text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  w public.withdrawal_requests;
begin
  perform private.require_role('admin');
  if p_resolution not in ('paid', 'released') or char_length(coalesce(btrim(p_note), '')) < 5 then
    raise exception 'Choose paid or released and record a reason.' using errcode = '22023';
  end if;
  select * into w from public.withdrawal_requests where id = p_id for update;
  if w.id is null or w.status <> 'needs_review' then
    raise exception 'Only a payout under review can be resolved here.' using errcode = 'P0001';
  end if;
  if p_resolution = 'paid' then
    if w.reservation = 'released' then
      -- The provider paid after RentMate released the earnings: this needs an audited manual adjustment first.
      raise exception 'The earnings were already released. Record a manual adjustment before marking this paid.'
        using errcode = 'P0001';
    end if;
    if w.reservation = 'held' then
      perform private.earnings_post(w.creator_id, 0, -w.tokens, w.tokens, 'withdrawal_paid', 'withdrawal', w.id::text,
                                    'withdrawal_paid:' || w.id, (select auth.uid()));
    end if;
    update public.withdrawal_requests set status = 'paid', reservation = 'paid', paid_at = coalesce(paid_at, now()),
      updated_at = now() where id = p_id;
    perform private.withdrawal_event(p_id, 'paid', p_note, (select auth.uid()));
  else
    if w.reservation = 'held' then
      perform private.release_withdrawal(w, 'failed', p_note, (select auth.uid()));
    elsif w.reservation = 'paid' then
      -- The provider returned a payout that had been paid: the earnings come back.
      perform private.earnings_post(w.creator_id, w.tokens, 0, -w.tokens, 'withdrawal_release', 'withdrawal',
                                    w.id::text, 'withdrawal_returned:' || w.id, (select auth.uid()));
      update public.withdrawal_requests set status = 'failed', reservation = 'released', failure_reason = left(p_note, 300),
        updated_at = now() where id = p_id;
      perform private.withdrawal_event(p_id, 'released', p_note, (select auth.uid()));
    else
      update public.withdrawal_requests set status = 'failed', failure_reason = left(p_note, 300), updated_at = now()
      where id = p_id;
    end if;
  end if;
  perform private.log_action('withdrawal_resolved_' || p_resolution, 'withdrawal', p_id::text, p_note);
end;
$$;
revoke execute on function public.admin_resolve_withdrawal(uuid, text, text) from public, anon;
grant execute on function public.admin_resolve_withdrawal(uuid, text, text) to authenticated;

-- Reconciliation: reserved earnings equal held reservations; paid out equals paid reservations.
create function public.admin_withdrawal_reconciliation()
returns table (creator_id uuid, reserved bigint, held bigint, paid_out bigint, paid bigint, ok boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query
  select x.creator_id, x.reserved, x.held, x.paid_out, x.paid, x.reserved = x.held and x.paid_out = x.paid
  from (
    select a.creator_id, a.reserved, a.paid_out,
           coalesce((select sum(w.tokens) from public.withdrawal_requests w
                     where w.creator_id = a.creator_id and w.reservation = 'held'), 0)::bigint as held,
           coalesce((select sum(w.tokens) from public.withdrawal_requests w
                     where w.creator_id = a.creator_id and w.reservation = 'paid'), 0)::bigint as paid
    from public.creator_earnings_accounts a
    where a.reserved <> 0 or a.paid_out <> 0
       or exists (select 1 from public.withdrawal_requests w where w.creator_id = a.creator_id)
  ) x;
end;
$$;
revoke execute on function public.admin_withdrawal_reconciliation() from public, anon;
grant execute on function public.admin_withdrawal_reconciliation() to authenticated;
