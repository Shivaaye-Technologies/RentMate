-- Fixes from the release and security audit of 20261203090000-20261203120000. Forward-only.
--   1. Verification results apply in the vendor's decision order (signed decided_at); stale, equal-time contradictory
--      and replayed results change nothing; a reference that ended failed/revoked/expired never re-verifies.
--   2. Payouts: an unknown provider outcome never releases reserved earnings (after the last attempt the payout goes
--      to review, still reserved); only a confirmed rejection releases. Provider events may name our payout key, so a
--      delayed success after a timeout still settles the payout once.
--   3. Payouts: eligibility (verification, suspension, Premium, bank account, reserved earnings) is re-checked right
--      before every submission; any change sends the payout to review without sending money.
--   4. Verification enforcement now also covers gifts, starting calls, joining live streams and private sessions, and
--      booking chat messages (in the database, so no client can bypass it).
--   5. Payments under review (amount mismatch, partial refunds) are resolved by two admins, tied to the provider's
--      payment id and a reconciliation reference; only the order's own tokens can be credited or the refunded share
--      reversed, each at most once.
--   6. Gifts go only to companions who may offer services now; no earnings accrue to an ineligible companion.
-- Nothing here enables enforcement, gifts, payouts or payments: every switch keeps its current value.

-- ===================== 1. Verification event ordering =====================
-- Each vendor result carries the vendor's decision time, inside the signed payload (the API checks the signature).
-- A result applies only when it is strictly newer than the decision already stored; an older or equal one is kept in
-- the event log as 'stale' or 'contradictory' and changes nothing. A vendor reference that ended failed, revoked or
-- expired can never become verified again: re-verification needs a new verification session (a new reference).
alter table private.user_verifications add column decided_at timestamptz;
update private.user_verifications set decided_at = coalesce(verified_at, updated_at);
alter table private.user_verification_events add column decided_at timestamptz;
alter table private.user_verification_events add column outcome text
  check (outcome is null or outcome in ('applied', 'stale', 'contradictory'));

drop function public.verification_record_result(text, text, uuid, text, text, text, text, boolean, text, text,
                                                timestamptz);
drop function private.record_verification(text, uuid, text, text, text, text, boolean, text, text, timestamptz, text,
                                          uuid, text);

create function private.record_verification(p_event text, p_user uuid, p_kind text, p_status text, p_provider text,
                                            p_ref text, p_adult boolean, p_gender text, p_last4 text,
                                            p_expires timestamptz, p_decided_at timestamptz, p_source text,
                                            p_actor uuid, p_note text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  st text := p_status;
  cur private.user_verifications;
  outcome text := 'applied';
begin
  if p_kind not in ('selfie', 'government_id') then
    raise exception 'Unknown verification kind.' using errcode = '22023';
  end if;
  if p_status not in ('pending', 'verified', 'failed', 'expired', 'revoked') then
    raise exception 'Unknown verification status.' using errcode = '22023';
  end if;
  if p_decided_at is null or p_decided_at > now() + interval '5 minutes' or p_decided_at < now() - interval '30 days' then
    raise exception 'The vendor decision time is missing, in the future or too old.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'Unknown user.' using errcode = 'P0001';
  end if;
  -- A government ID that does not prove the person is an adult is never "verified".
  if p_kind = 'government_id' and st = 'verified' and (p_adult is not true or p_gender is null) then
    st := 'failed';
  end if;
  -- One decision at a time per person and check, so two results cannot both look "newest".
  perform pg_advisory_xact_lock(hashtextextended('verification:' || p_user || ':' || p_kind, 0));
  if exists (select 1 from private.user_verification_events e where e.event_key = p_event) then
    return 'duplicate';
  end if;
  select * into cur from private.user_verifications v where v.user_id = p_user and v.kind = p_kind;
  if cur.user_id is not null then
    if cur.decided_at is not null and p_decided_at < cur.decided_at then
      outcome := 'stale';
    elsif cur.decided_at is not null and p_decided_at = cur.decided_at then
      outcome := case when st = cur.status and p_ref = cur.provider_ref then 'stale' else 'contradictory' end;
    elsif st = 'verified' and p_ref = cur.provider_ref and cur.status in ('failed', 'revoked', 'expired') then
      outcome := 'contradictory';
    end if;
  end if;
  insert into private.user_verification_events (event_key, user_id, kind, status, provider, provider_ref, source, actor,
                                                note, decided_at, outcome)
  values (p_event, p_user, p_kind, st, p_provider, p_ref, p_source, p_actor, left(p_note, 300), p_decided_at, outcome)
  on conflict (event_key) do nothing;
  if not found then return 'duplicate'; end if;
  if outcome <> 'applied' then
    return outcome;
  end if;
  insert into private.user_verifications as v (user_id, kind, status, provider, provider_ref, adult, verified_gender,
                                               id_last4, verified_at, expires_at, decided_at, updated_at)
  values (p_user, p_kind, st, p_provider, p_ref,
          case when p_kind = 'government_id' then p_adult end,
          case when p_kind = 'government_id' then p_gender end,
          case when p_kind = 'government_id' then upper(right(p_last4, 4)) end,
          case when st = 'verified' then now() end, p_expires, p_decided_at, now())
  on conflict (user_id, kind) do update
    set status = excluded.status, provider = excluded.provider, provider_ref = excluded.provider_ref,
        adult = coalesce(excluded.adult, v.adult), verified_gender = coalesce(excluded.verified_gender, v.verified_gender),
        id_last4 = coalesce(excluded.id_last4, v.id_last4),
        verified_at = case when excluded.status = 'verified' then now() else v.verified_at end,
        expires_at = excluded.expires_at, decided_at = excluded.decided_at, updated_at = now();
  perform private.notify(p_user, 'verification_updated',
    case st when 'verified' then 'Verification complete' when 'pending' then 'Verification in progress'
            else 'Verification needs attention' end,
    case p_kind when 'selfie' then 'Selfie check' else 'Identity and age check' end, null);
  return st;
end;
$$;
revoke execute on function private.record_verification(text, uuid, text, text, text, text, boolean, text, text,
                                                       timestamptz, timestamptz, text, uuid, text)
  from public, anon, authenticated;

create function public.verification_record_result(p_secret text, p_event text, p_user uuid, p_kind text,
                                                  p_status text, p_provider text, p_ref text,
                                                  p_decided_at timestamptz,
                                                  p_adult boolean default null, p_gender text default null,
                                                  p_last4 text default null, p_expires timestamptz default null)
returns text language plpgsql security definer set search_path = ''
as $$
begin
  if not private.integration_secret_ok('verification', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return private.record_verification(p_event, p_user, p_kind, p_status, p_provider, p_ref, p_adult, p_gender, p_last4,
                                     p_expires, p_decided_at, 'webhook', null, null);
end;
$$;
revoke execute on function public.verification_record_result(text, text, uuid, text, text, text, text, timestamptz,
                                                             boolean, text, text, timestamptz) from public;
grant execute on function public.verification_record_result(text, text, uuid, text, text, text, text, timestamptz,
                                                           boolean, text, text, timestamptz) to anon, authenticated;

-- Manual review: decided now, under a new reference each time (so it never collides with a vendor reference).
create or replace function public.admin_record_verification(p_user uuid, p_kind text, p_status text, p_note text,
                                                            p_adult boolean default null, p_gender text default null,
                                                            p_last4 text default null)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  st text;
  review uuid := gen_random_uuid();
begin
  perform private.require_role('admin');
  if char_length(coalesce(btrim(p_note), '')) < 5 then
    raise exception 'Record what was checked (at least 5 characters).' using errcode = '22023';
  end if;
  st := private.record_verification('admin:' || review, p_user, p_kind, p_status, 'manual_review',
                                    'admin:' || review, p_adult, p_gender, p_last4, null, clock_timestamp(), 'admin',
                                    (select auth.uid()), p_note);
  perform private.log_action('verification_' || st, 'user', p_user::text, p_note, jsonb_build_object('kind', p_kind));
  return st;
end;
$$;

-- ===================== 3/4. Verification enforcement on more routes =====================
create or replace function private.enforce_member_verification()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'likes' then
    perform private.require_verified(new.liker_id, false, 'liking profiles');
  elsif tg_table_name = 'messages' then
    perform private.require_verified(new.sender_id, false, 'sending messages');
  elsif tg_table_name = 'call_sessions' then
    perform private.require_verified(new.caller_id, false, 'starting calls');
  elsif tg_table_name = 'booking_messages' then
    -- System messages are written by the database itself. A member's text message gets its sender from another
    -- trigger that may run after this one, so fall back to the signed-in user.
    if coalesce(new.kind, 'text') = 'text' and coalesce(new.sender_id, (select auth.uid())) is not null then
      perform private.require_verified(coalesce(new.sender_id, (select auth.uid())), false, 'sending booking messages');
    end if;
  end if;
  return new;
end;
$$;
create trigger b_require_verification before insert on public.call_sessions
  for each row execute function private.enforce_member_verification();
create trigger b_require_verification before insert on public.booking_messages
  for each row execute function private.enforce_member_verification();

-- Live streams: joining as a viewer needs the member checks when enforcement is on (live_room_for uses this too).
create or replace function private.watch_problems(p_stream uuid, p_user uuid, p_viewer_country text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select private.watch_problems_core(p_stream, p_user, p_viewer_country)
         || case when private.is_suspended(p_user) then array['account_suspended'] else '{}'::text[] end
         -- A suspended creator's streams disappear for viewers.
         || case when exists (select 1 from public.live_streams s
                              where s.id = p_stream and s.creator_id <> p_user and private.is_suspended(s.creator_id))
                 then array['stream_not_found'] else '{}'::text[] end
         || case when private.verification_enforced() and cardinality(private.missing_verifications(p_user, false)) > 0
                 then array['verification_required'] else '{}'::text[] end;
$$;

-- Private live sessions: the same for the person joining.
create or replace function public.live_session_check(p_session uuid, p_viewer_country text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select private.live_session_check_core(p_session, p_viewer_country)
         || case when private.is_suspended((select auth.uid())) then array['account_suspended'] else '{}'::text[] end
         || case when exists (
              select 1 from public.private_sessions ps
              where ps.id = p_session
                and private.is_suspended(case when ps.creator_id = (select auth.uid()) then ps.viewer_id
                                              else ps.creator_id end))
            then array['participant_suspended'] else '{}'::text[] end
         || case when private.verification_enforced()
                      and cardinality(private.missing_verifications((select auth.uid()), false)) > 0
                 then array['verification_required'] else '{}'::text[] end;
$$;

-- ===================== 2/3. Payout safety and eligibility =====================
-- Never release reserved earnings when the provider's answer is unknown (a timeout may hide an accepted payout).
-- Only a confirmed rejection, before the provider accepted the payout, returns the earnings.
create or replace function public.payouts_mark_retry(p_secret text, p_id uuid, p_reason text)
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
    -- The earnings stay reserved: a person reconciles with the provider (it may have paid).
    update public.withdrawal_requests
       set status = 'needs_review', lease_until = null, next_attempt_at = null, updated_at = now(),
           failure_reason = left('Outcome unknown after ' || w.attempts || ' attempts: ' || coalesce(p_reason, ''), 300)
     where id = p_id;
    perform private.withdrawal_event(p_id, 'needs_review', 'Outcome unknown after ' || w.attempts || ' attempts');
    return 'needs_review';
  end if;
  update public.withdrawal_requests
     set status = 'approved', lease_until = null, failure_reason = left(p_reason, 300),
         next_attempt_at = now() + make_interval(mins => (2 ^ least(w.attempts, 10))::int), updated_at = now()
   where id = p_id;
  perform private.withdrawal_event(p_id, 'retry', p_reason);
  return 'retry';
end;
$$;

create function public.payouts_mark_rejected(p_secret text, p_id uuid, p_reason text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  w public.withdrawal_requests;
begin
  if not private.integration_secret_ok('payouts', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into w from public.withdrawal_requests where id = p_id for update;
  if w.id is null or w.status <> 'processing' or w.provider_ref is not null or w.reservation <> 'held' then
    raise exception 'Only a payout the provider has not accepted can be marked rejected.' using errcode = 'P0001';
  end if;
  perform private.withdrawal_event(p_id, 'failed', 'Provider rejected: ' || coalesce(p_reason, ''));
  perform private.release_withdrawal(w, 'failed', 'The payout was rejected: ' || coalesce(p_reason, 'no reason given'), null);
  return 'failed';
end;
$$;
revoke execute on function public.payouts_mark_rejected(text, uuid, text) from public;
grant execute on function public.payouts_mark_rejected(text, uuid, text) to anon, authenticated;

-- What would stop this payout being sent now (empty when it may go). Checked immediately before every submission.
create function private.payout_send_blockers(w public.withdrawal_requests)
returns text[] language sql stable security definer set search_path = ''
as $$
  select array_remove(
    array_remove(array_remove(array_remove(private.withdrawal_blockers(w.creator_id), 'open_request'), 'no_rate'),
                 'withdrawals_off')
    || array[
      case when not exists (select 1 from private.payout_accounts pa where pa.creator_id = w.creator_id
                            and pa.status = 'verified' and pa.beneficiary_ref = w.beneficiary_ref)
           then 'bank_account_changed' end,
      case when w.reservation <> 'held'
             or coalesce((select a.reserved from public.creator_earnings_accounts a where a.creator_id = w.creator_id), 0)
                < w.tokens
           then 'reservation_missing' end
    ], null);
$$;
revoke execute on function private.payout_send_blockers(public.withdrawal_requests) from public, anon, authenticated;

create or replace function public.payouts_claim(p_secret text, p_limit int default 20)
returns table (id uuid, amount_paise bigint, beneficiary_ref text, idempotency_key text, attempt int)
language plpgsql security definer set search_path = ''
as $$
declare
  w public.withdrawal_requests;
  b text[];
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
    -- Fail closed: anything that changed since approval (verification, suspension, Premium, bank account, reserved
    -- earnings) stops the payout and keeps the earnings reserved for a person to decide.
    b := private.payout_send_blockers(w);
    if cardinality(b) > 0 then
      update public.withdrawal_requests
         set status = 'needs_review', lease_until = null, next_attempt_at = null, updated_at = now(),
             failure_reason = left('Eligibility changed before sending: ' || array_to_string(b, ', '), 300)
       where withdrawal_requests.id = w.id;
      perform private.withdrawal_event(w.id, 'needs_review', 'Not sent: ' || array_to_string(b, ', '));
      continue;
    end if;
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

-- Provider events may name our payout key ("payout:<id>"), so a result for a payout whose submission timed out (no
-- provider reference recorded) still settles it. A confirmed provider result settles a reserved payout from any
-- unsettled state, including review; anything that contradicts what already happened goes to review.
drop function public.payouts_record_event(text, text, text, text, text, text, uuid, text);
create function public.payouts_record_event(p_secret text, p_event text, p_kind text, p_reference text, p_status text,
                                            p_reason text default null, p_creator uuid default null,
                                            p_last4 text default null, p_payout_key text default null)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  w public.withdrawal_requests;
  outcome text;
  final_outcome text;
  wid uuid;
begin
  if not private.integration_secret_ok('payouts', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  -- Claim the event id first: a simultaneous duplicate delivery waits on this key, then finds it taken.
  insert into private.payout_webhook_events (event_id, kind, reference, status, outcome)
  values (p_event, coalesce(p_kind, '?'), coalesce(p_reference, '?'), coalesce(p_status, '?'), 'pending')
  on conflict (event_id) do nothing;
  if not found then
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
    if w.id is null and p_payout_key ~ '^payout:[0-9a-f-]{36}$' then
      wid := substr(p_payout_key, 8)::uuid;
      select * into w from public.withdrawal_requests where id = wid for update;
      if w.id is not null and w.provider_ref is null then
        update public.withdrawal_requests set provider_ref = p_reference, updated_at = now() where id = w.id;
        perform private.withdrawal_event(w.id, 'submitted', 'Provider reference from its event: ' || p_reference);
      elsif w.id is not null and w.provider_ref <> p_reference then
        w := null;  -- the key names a payout the provider knows under another reference
      end if;
    end if;
    if w.id is null then
      outcome := 'unknown_payout';
    elsif p_status = 'paid' and w.reservation = 'held'
          and w.status in ('approved', 'processing', 'submitted', 'needs_review') then
      perform private.earnings_post(w.creator_id, 0, -w.tokens, w.tokens, 'withdrawal_paid', 'withdrawal', w.id::text,
                                    'withdrawal_paid:' || w.id);
      update public.withdrawal_requests
         set status = 'paid', reservation = 'paid', paid_at = now(), lease_until = null, next_attempt_at = null,
             updated_at = now()
       where id = w.id;
      perform private.withdrawal_event(w.id, 'paid', p_reference);
      perform private.notify(w.creator_id, 'withdrawal_updated', 'Withdrawal paid', 'Your withdrawal was sent.', null);
      outcome := 'paid';
    elsif p_status = 'failed' and w.reservation = 'held'
          and w.status in ('processing', 'submitted', 'needs_review') then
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
  final_outcome := outcome;
  update private.payout_webhook_events e set outcome = final_outcome where e.event_id = p_event;
  return outcome;
end;
$$;
revoke execute on function public.payouts_record_event(text, text, text, text, text, text, uuid, text, text) from public;
grant execute on function public.payouts_record_event(text, text, text, text, text, text, uuid, text, text)
  to anon, authenticated;

-- ===================== 5. Payment review resolution =====================
alter table public.payment_orders add column captured_paise bigint check (captured_paise is null or captured_paise >= 0);
alter table public.payment_orders add column refunded_paise bigint not null default 0 check (refunded_paise >= 0);
alter table public.payment_orders add column review_kind text
  check (review_kind is null or review_kind in ('amount_mismatch', 'partial_refund'));
alter table public.payment_orders drop constraint payment_orders_status_check;
alter table public.payment_orders add constraint payment_orders_status_check check (status in (
  'created', 'pending', 'paid', 'failed', 'refunded', 'refunded_shortfall', 'needs_review', 'partially_refunded',
  'closed'));
alter table public.payment_orders drop constraint paid_has_payment;
alter table public.payment_orders add constraint paid_has_payment
  check (status not in ('paid', 'refunded', 'refunded_shortfall', 'partially_refunded') or payment_id is not null);
alter table private.payment_webhook_events add column amount_paise bigint;

create or replace function public.payments_record_event(p_secret text, p_event text, p_type text, p_payment text,
                                                        p_provider_order text, p_amount bigint, p_currency text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  o public.payment_orders;
  outcome text;
  final_outcome text;
  bal bigint;
  back bigint;
begin
  if not private.integration_secret_ok('payments', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  -- Claim the event id first: a simultaneous duplicate delivery waits on this key, then finds it taken.
  insert into private.payment_webhook_events (event_id, event_type, payment_id, outcome, amount_paise)
  values (p_event, coalesce(p_type, '?'), p_payment, 'pending', p_amount)
  on conflict (event_id) do nothing;
  if not found then return 'duplicate'; end if;

  if p_type = 'payment.captured' then
    select * into o from public.payment_orders where provider_order_id = p_provider_order for update;
    if o.id is null then
      outcome := 'unknown_order';
    elsif o.status = 'paid' and o.payment_id = p_payment then
      outcome := 'already_paid';
    elsif o.status not in ('pending', 'failed') then
      outcome := 'ignored_' || o.status;
    elsif p_amount is distinct from o.total_paise or p_currency is distinct from o.currency then
      update public.payment_orders
         set status = 'needs_review', review_kind = 'amount_mismatch', payment_id = p_payment, captured_paise = p_amount,
             updated_at = now(),
             note = left(format('Captured %s %s for an order of %s %s', p_amount, p_currency, o.total_paise, o.currency), 300)
       where id = o.id;
      perform private.log_action('payment_amount_mismatch', 'payment_order', o.id::text, 'Captured amount differs',
        jsonb_build_object('captured', p_amount, 'expected', o.total_paise));
      outcome := 'needs_review';
    else
      perform private.ledger_post(o.user_id, o.tokens + o.bonus_tokens, 'token_purchase', 'payment_order', o.id::text,
                                  'web_payment:' || p_payment);
      update public.payment_orders
         set status = 'paid', payment_id = p_payment, captured_paise = p_amount,
             ledger_entry = (select l.id from public.token_ledger l where l.idempotency_key = 'web_payment:' || p_payment),
             paid_at = now(), updated_at = now()
       where id = o.id;
      perform private.notify(o.user_id, 'payment_updated', 'Tokens added', 'Your token purchase is complete.', null);
      outcome := 'credited';
    end if;
  elsif p_type = 'payment.failed' then
    select * into o from public.payment_orders where provider_order_id = p_provider_order for update;
    if o.id is null then
      outcome := 'unknown_order';
    elsif o.status = 'pending' then
      update public.payment_orders set status = 'failed', updated_at = now() where id = o.id;
      outcome := 'failed';
    else
      outcome := 'ignored_' || o.status;
    end if;
  elsif p_type = 'refund.processed' then
    select * into o from public.payment_orders where payment_id = p_payment for update;
    if o.id is null then
      outcome := 'unknown_payment';
    elsif o.status in ('refunded', 'refunded_shortfall', 'closed') then
      outcome := 'already_refunded';
    elsif o.status = 'paid' and coalesce(p_amount, 0) = o.total_paise and o.refunded_paise = 0 then
      bal := coalesce((select w.balance from public.token_wallets w where w.user_id = o.user_id), 0);
      back := least(bal, o.tokens + o.bonus_tokens);
      if back > 0 then
        perform private.ledger_post(o.user_id, -back, 'purchase_reversal', 'payment_order', o.id::text,
                                    'web_refund:' || p_payment);
      end if;
      update public.payment_orders
         set status = case when back < o.tokens + o.bonus_tokens then 'refunded_shortfall' else 'refunded' end,
             refunded_paise = o.total_paise, updated_at = now(),
             note = format('Reversed %s of %s tokens', back, o.tokens + o.bonus_tokens)
       where id = o.id;
      if back < o.tokens + o.bonus_tokens then
        perform private.log_action('payment_refund_shortfall', 'user', o.user_id::text, 'Tokens already spent',
          jsonb_build_object('granted', o.tokens + o.bonus_tokens, 'reversed', back));
      end if;
      outcome := case when back < o.tokens + o.bonus_tokens then 'refunded_shortfall' else 'refunded' end;
    elsif o.status in ('paid', 'needs_review', 'partially_refunded') and coalesce(p_amount, 0) > 0 then
      -- Partial (or further) refunds have no automatic token rule: record the amount and hand it to a person.
      update public.payment_orders
         set status = 'needs_review', review_kind = coalesce(review_kind, 'partial_refund'),
             refunded_paise = least(o.refunded_paise + p_amount, o.total_paise), updated_at = now(),
             note = left(format('Refunded %s of %s so far', least(o.refunded_paise + p_amount, o.total_paise),
                                o.total_paise), 300)
       where id = o.id;
      outcome := 'needs_review';
    else
      outcome := 'ignored_' || o.status;
    end if;
  else
    outcome := 'ignored_type';
  end if;
  final_outcome := outcome;
  update private.payment_webhook_events e set outcome = final_outcome where e.event_id = p_event;
  return outcome;
end;
$$;

-- Two people resolve a payment under review, tied to the provider's payment id and a reconciliation reference.
-- The only token movements allowed are fixed by the order: credit exactly the order's tokens (amount mismatch the
-- business accepts), or reverse the refunded share of them. Nothing else can be credited or refunded here.
create table public.payment_resolutions (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.payment_orders (id),
  resolution text not null check (resolution in ('credit_tokens', 'reverse_refunded', 'close_no_tokens')),
  payment_ref text not null check (payment_ref ~ '^[A-Za-z0-9_]{3,64}$'),
  reconciliation_ref text not null check (char_length(btrim(reconciliation_ref)) between 5 and 120),
  evidence text not null check (char_length(btrim(evidence)) between 20 and 1000),
  proposed_by uuid not null,
  proposed_at timestamptz not null default now(),
  status text not null default 'proposed' check (status in ('proposed', 'applied', 'rejected')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 300),
  tokens_moved bigint,
  constraint second_person check (decided_by is null or decided_by <> proposed_by),
  constraint decided_together check ((status = 'proposed') = (decided_by is null))
);
-- One open proposal and at most one applied resolution per order.
create unique index payment_resolutions_one_open on public.payment_resolutions (order_id) where status = 'proposed';
create unique index payment_resolutions_one_applied on public.payment_resolutions (order_id) where status = 'applied';
alter table public.payment_resolutions enable row level security;
revoke all on public.payment_resolutions from public, anon, authenticated;

create function private.payment_resolution_rules()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or old.status <> 'proposed'
     or (new.order_id, new.resolution, new.payment_ref, new.reconciliation_ref, new.evidence, new.proposed_by,
         new.proposed_at)
        is distinct from
        (old.order_id, old.resolution, old.payment_ref, old.reconciliation_ref, old.evidence, old.proposed_by,
         old.proposed_at) then
    raise exception 'Payment resolutions cannot be changed once written.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.payment_resolution_rules() from public, anon, authenticated;
create trigger rules before update or delete on public.payment_resolutions
  for each row execute function private.payment_resolution_rules();

create function public.admin_propose_payment_resolution(p_order uuid, p_resolution text, p_payment_ref text,
                                                        p_reconciliation_ref text, p_evidence text)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  o public.payment_orders;
  rid bigint;
begin
  perform private.require_role('admin');
  select * into o from public.payment_orders where id = p_order;
  if o.id is null or o.status <> 'needs_review' then
    raise exception 'Only a payment under review can be resolved.' using errcode = 'P0001';
  end if;
  if o.payment_id is distinct from p_payment_ref then
    raise exception 'The provider payment id does not match this order.' using errcode = '22023';
  end if;
  if p_resolution = 'credit_tokens' and (o.review_kind <> 'amount_mismatch' or o.ledger_entry is not null) then
    raise exception 'Tokens can be credited only for an uncredited amount mismatch.' using errcode = 'P0001';
  end if;
  if p_resolution = 'reverse_refunded' and (o.refunded_paise = 0 or o.ledger_entry is null) then
    raise exception 'Only refunded money on a credited order can be reversed.' using errcode = 'P0001';
  end if;
  if p_resolution = 'close_no_tokens' and o.ledger_entry is not null then
    raise exception 'This order credited tokens; reverse the refunded share instead.' using errcode = 'P0001';
  end if;
  insert into public.payment_resolutions (order_id, resolution, payment_ref, reconciliation_ref, evidence, proposed_by)
  values (p_order, p_resolution, p_payment_ref, btrim(p_reconciliation_ref), btrim(p_evidence), (select auth.uid()))
  returning id into rid;
  perform private.log_action('payment_resolution_proposed', 'payment_order', p_order::text, p_evidence,
    jsonb_build_object('resolution', p_resolution, 'reconciliation_ref', p_reconciliation_ref, 'proposal', rid));
  return rid;
end;
$$;
revoke execute on function public.admin_propose_payment_resolution(uuid, text, text, text, text) from public, anon;
grant execute on function public.admin_propose_payment_resolution(uuid, text, text, text, text) to authenticated;

create function public.admin_decide_payment_resolution(p_resolution bigint, p_approve boolean, p_note text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  res public.payment_resolutions;
  o public.payment_orders;
  due bigint;
  bal bigint;
  back bigint := 0;
  credited bigint := 0;
begin
  perform private.require_role('admin');
  select * into res from public.payment_resolutions where id = p_resolution for update;
  if res.id is null or res.status <> 'proposed' then
    raise exception 'Only a proposed resolution can be decided.' using errcode = 'P0001';
  end if;
  if res.proposed_by = (select auth.uid()) then
    raise exception 'A second admin must decide this resolution.' using errcode = '42501';
  end if;
  select * into o from public.payment_orders where id = res.order_id for update;
  if not p_approve then
    update public.payment_resolutions set status = 'rejected', decided_by = (select auth.uid()), decided_at = now(),
      decision_note = left(p_note, 300) where id = res.id;
    perform private.log_action('payment_resolution_rejected', 'payment_order', o.id::text, p_note);
    return 'rejected';
  end if;
  if o.status <> 'needs_review' or o.payment_id is distinct from res.payment_ref then
    raise exception 'The order changed since this was proposed.' using errcode = 'P0001';
  end if;
  if res.resolution = 'credit_tokens' then
    -- Same key as an automatic capture, so the order can never be credited twice.
    perform private.ledger_post(o.user_id, o.tokens + o.bonus_tokens, 'token_purchase', 'payment_order', o.id::text,
                                'web_payment:' || o.payment_id, (select auth.uid()));
    credited := o.tokens + o.bonus_tokens;
    update public.payment_orders
       set status = case when o.refunded_paise > 0 then 'partially_refunded' else 'paid' end,
           ledger_entry = (select l.id from public.token_ledger l where l.idempotency_key = 'web_payment:' || o.payment_id),
           paid_at = coalesce(paid_at, now()), updated_at = now()
     where id = o.id;
  elsif res.resolution = 'reverse_refunded' then
    -- The refunded share of the tokens, rounded down, never more than the wallet holds.
    due := ((o.tokens + o.bonus_tokens) * o.refunded_paise) / o.total_paise;
    bal := coalesce((select w.balance from public.token_wallets w where w.user_id = o.user_id), 0);
    back := least(bal, due);
    if back > 0 then
      perform private.ledger_post(o.user_id, -back, 'purchase_reversal', 'payment_order', o.id::text,
                                  'web_refund_review:' || o.id, (select auth.uid()));
    end if;
    update public.payment_orders
       set status = case when o.refunded_paise >= o.total_paise then
                           case when back < due then 'refunded_shortfall' else 'refunded' end
                         else 'partially_refunded' end,
           note = left(format('Reversed %s of %s refunded tokens', back, due), 300), updated_at = now()
     where id = o.id;
  else
    update public.payment_orders set status = 'closed', updated_at = now() where id = o.id;
  end if;
  update public.payment_resolutions
     set status = 'applied', decided_by = (select auth.uid()), decided_at = now(), decision_note = left(p_note, 300),
         tokens_moved = credited - back
   where id = res.id;
  perform private.log_action('payment_resolution_applied', 'payment_order', o.id::text, p_note,
    jsonb_build_object('resolution', res.resolution, 'tokens', credited - back,
                       'reconciliation_ref', res.reconciliation_ref));
  return res.resolution;
end;
$$;
revoke execute on function public.admin_decide_payment_resolution(bigint, boolean, text) from public, anon;
grant execute on function public.admin_decide_payment_resolution(bigint, boolean, text) to authenticated;

create function public.admin_list_payment_resolutions(p_order uuid default null)
returns setof public.payment_resolutions language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query select * from public.payment_resolutions r where p_order is null or r.order_id = p_order
               order by r.id desc limit 500;
end;
$$;
revoke execute on function public.admin_list_payment_resolutions(uuid) from public, anon;
grant execute on function public.admin_list_payment_resolutions(uuid) to authenticated;

-- Reconciliation now also covers review credits, refunded shares and closed orders.
create or replace function public.admin_payment_reconciliation()
returns table (order_id uuid, status text, expected bigint, credited bigint, reversed bigint, ok boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query
  select x.id, x.status, x.expected, x.credited, x.reversed,
         case when x.status = 'paid' then x.credited = x.expected and x.reversed = 0
              when x.status = 'refunded' then x.credited = x.expected and x.reversed = x.expected
              when x.status in ('refunded_shortfall', 'partially_refunded')
                then x.credited = x.expected and x.reversed <= x.expected
              when x.status = 'needs_review' then x.credited in (0, x.expected) and x.reversed <= x.credited
              else x.credited = 0 and x.reversed = 0 end
  from (
    select o.id, o.status, (o.tokens + o.bonus_tokens) as expected,
           coalesce((select sum(l.delta) from public.token_ledger l
                     where l.idempotency_key = 'web_payment:' || o.payment_id), 0)::bigint as credited,
           coalesce((select -sum(l.delta) from public.token_ledger l
                     where l.idempotency_key in ('web_refund:' || o.payment_id, 'web_refund_review:' || o.id)), 0)::bigint
             as reversed
    from public.payment_orders o
  ) x;
end;
$$;

-- ===================== 4/6. Gifts: sender verification and recipient eligibility =====================
create or replace function public.send_gift(p_gift text, p_recipient uuid, p_context_type text, p_context_id uuid, p_idem text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  s public.gift_settings;
  v public.gift_catalog_versions;
  prior public.gift_sends;
  gid uuid := gen_random_uuid();
  comm bigint;
  entry bigint;
  n int;
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if char_length(coalesce(p_idem, '')) not between 8 and 160 then
    raise exception 'Missing request key.' using errcode = '22023';
  end if;
  -- One gift per request key: a retried request returns the first result.
  select * into prior from public.gift_sends where idempotency_key = 'gift:' || me || ':' || p_idem;
  if prior.id is not null then
    if prior.sender_id <> me or prior.recipient_id <> p_recipient or prior.gift_key <> p_gift then
      raise exception 'This request key was already used for a different gift.' using errcode = '23505';
    end if;
    return prior.id;
  end if;
  select * into s from public.gift_settings where id = 1;
  if not s.sandbox_enabled then
    raise exception 'Gifts are not available yet.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles p where p.id = me and p.is_tester)
     or not exists (select 1 from public.profiles p where p.id = p_recipient and p.is_tester) then
    raise exception 'Gifts are in testing and only work between test accounts.' using errcode = 'P0001';
  end if;
  if p_recipient = me then raise exception 'You cannot send yourself a gift.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.companion_profiles c where c.user_id = p_recipient and c.status = 'approved') then
    raise exception 'Gifts can only be sent to approved companions.' using errcode = 'P0001';
  end if;
  if private.is_suspended(me) or private.is_suspended(p_recipient) then
    raise exception 'Gifts are not available for this account.' using errcode = 'P0001';
  end if;
  -- The sender needs the member checks when enforcement is on, and gifts only go to companions who may offer services
  -- now (approved, verified when enforced, Premium rule), so no earnings accrue to someone who cannot work.
  perform private.require_verified(me, false, 'sending gifts');
  if not private.companion_bookable(p_recipient) then
    raise exception 'This companion cannot receive gifts right now.'
      using errcode = 'P0001', detail = 'companion:' || array_to_string(private.companion_blockers(p_recipient), ',');
  end if;
  if exists (select 1 from public.blocks b where (b.blocker_id = me and b.blocked_id = p_recipient)
                                            or (b.blocker_id = p_recipient and b.blocked_id = me)) then
    raise exception 'You cannot send a gift to this person.' using errcode = 'P0001';
  end if;
  if not private.gift_context_ok(me, p_recipient, p_context_type, p_context_id) then
    raise exception 'Gifts can be sent during a booking, a call or a match chat with this person.' using errcode = 'P0001';
  end if;
  v := private.current_gift(p_gift);
  if v.id is null or not v.active then
    raise exception 'This gift is not available.' using errcode = 'P0001';
  end if;
  -- Daily caps, counted after locking the sender's wallet so parallel requests cannot pass together.
  insert into public.token_wallets (user_id) values (me) on conflict (user_id) do nothing;
  perform 1 from public.token_wallets w where w.user_id = me for update;
  -- A simultaneous retry waited for the lock above: it now sees the first gift and returns it.
  select * into prior from public.gift_sends where idempotency_key = 'gift:' || me || ':' || p_idem;
  if prior.id is not null then
    if prior.recipient_id <> p_recipient or prior.gift_key <> p_gift then
      raise exception 'This request key was already used for a different gift.' using errcode = '23505';
    end if;
    return prior.id;
  end if;
  select count(*) into n from public.gift_sends g where g.sender_id = me and g.created_at > now() - interval '24 hours';
  if n >= s.daily_sender_cap then
    raise exception 'Daily gift limit reached. Try again tomorrow.' using errcode = 'P0001';
  end if;
  select count(*) into n from public.gift_sends g
  where g.sender_id = me and g.recipient_id = p_recipient and g.created_at > now() - interval '24 hours';
  if n >= s.daily_pair_cap then
    raise exception 'Daily limit for gifts to this person reached.' using errcode = 'P0001';
  end if;

  comm := floor(v.token_price * v.commission_pct / 100);
  entry := private.ledger_post(me, -v.token_price, 'gift_purchase', 'gift', gid::text, 'gift:' || me || ':' || p_idem, me);
  insert into public.gift_sends (id, sender_id, recipient_id, gift_key, version_id, context_type, context_id,
                                 token_price, commission_pct, commission_tokens, creator_tokens, ledger_entry,
                                 idempotency_key)
  values (gid, me, p_recipient, v.gift_key, v.id, p_context_type, p_context_id, v.token_price, v.commission_pct, comm,
          v.token_price - comm, entry, 'gift:' || me || ':' || p_idem);
  if v.token_price - comm > 0 then
    perform private.earnings_post(p_recipient, v.token_price - comm, 0, 0, 'gift_earning', 'gift', gid::text,
                                  'gift_earning:' || gid);
  end if;
  perform private.revenue_post('gift', gid::text, comm, 'gift_commission:' || gid);
  -- Generic copy only: no sender name, amount or gift in the notification (lock-screen safe).
  perform private.notify(p_recipient, 'gift_received', 'You received a gift', 'Open RentMate to see it.', null);
  return gid;
end;
$$;
