-- Rollback for 20261203130000_audit_fixes.sql. NOT a migration. Run by hand only after review.
-- Restores the definitions from 20261203090000-20261203120000 (the audit's original behaviour, including its
-- defects) and removes payment resolutions. Assumes no payment is 'partially_refunded' or 'closed' and no resolution
-- exists (true before launch); otherwise the constraints below refuse until those rows are archived.
drop trigger if exists b_require_verification on public.call_sessions;
drop trigger if exists b_require_verification on public.booking_messages;

drop function if exists public.admin_list_payment_resolutions(uuid);
drop function if exists public.admin_decide_payment_resolution(bigint, boolean, text);
drop function if exists public.admin_propose_payment_resolution(uuid, text, text, text, text);
drop table if exists public.payment_resolutions;
drop function if exists private.payment_resolution_rules();

drop function if exists public.payouts_record_event(text, text, text, text, text, text, uuid, text, text);
drop function if exists public.payouts_mark_rejected(text, uuid, text);
drop function if exists private.payout_send_blockers(public.withdrawal_requests);

drop function if exists public.verification_record_result(text, text, uuid, text, text, text, text, timestamptz, boolean,
                                                          text, text, timestamptz);
drop function if exists private.record_verification(text, uuid, text, text, text, text, boolean, text, text,
                                                    timestamptz, timestamptz, text, uuid, text);
alter table private.user_verifications drop column if exists decided_at;
alter table private.user_verification_events drop column if exists decided_at;
alter table private.user_verification_events drop column if exists outcome;

alter table public.payment_orders drop constraint payment_orders_status_check;
alter table public.payment_orders add constraint payment_orders_status_check check (status in ('created', 'pending',
  'paid', 'failed', 'refunded', 'refunded_shortfall', 'needs_review'));
alter table public.payment_orders drop constraint paid_has_payment;
alter table public.payment_orders add constraint paid_has_payment
  check (status not in ('paid', 'refunded', 'refunded_shortfall') or payment_id is not null);
alter table public.payment_orders drop column if exists captured_paise;
alter table public.payment_orders drop column if exists refunded_paise;
alter table public.payment_orders drop column if exists review_kind;
alter table private.payment_webhook_events drop column if exists amount_paise;

create or replace function private.record_verification(p_event text, p_user uuid, p_kind text, p_status text, p_provider text,
                                            p_ref text, p_adult boolean, p_gender text, p_last4 text,
                                            p_expires timestamptz, p_source text, p_actor uuid, p_note text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  st text := p_status;
begin
  if p_kind not in ('selfie', 'government_id') then
    raise exception 'Unknown verification kind.' using errcode = '22023';
  end if;
  if p_status not in ('pending', 'verified', 'failed', 'expired', 'revoked') then
    raise exception 'Unknown verification status.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'Unknown user.' using errcode = 'P0001';
  end if;
  -- A government ID that does not prove the person is an adult is never "verified".
  if p_kind = 'government_id' and st = 'verified' and (p_adult is not true or p_gender is null) then
    st := 'failed';
  end if;
  insert into private.user_verification_events (event_key, user_id, kind, status, provider, provider_ref, source, actor, note)
  values (p_event, p_user, p_kind, st, p_provider, p_ref, p_source, p_actor, left(p_note, 300))
  on conflict (event_key) do nothing;
  if not found then return 'duplicate'; end if;
  insert into private.user_verifications as v (user_id, kind, status, provider, provider_ref, adult, verified_gender,
                                               id_last4, verified_at, expires_at, updated_at)
  values (p_user, p_kind, st, p_provider, p_ref,
          case when p_kind = 'government_id' then p_adult end,
          case when p_kind = 'government_id' then p_gender end,
          case when p_kind = 'government_id' then upper(right(p_last4, 4)) end,
          case when st = 'verified' then now() end, p_expires, now())
  on conflict (user_id, kind) do update
    set status = excluded.status, provider = excluded.provider, provider_ref = excluded.provider_ref,
        adult = coalesce(excluded.adult, v.adult), verified_gender = coalesce(excluded.verified_gender, v.verified_gender),
        id_last4 = coalesce(excluded.id_last4, v.id_last4),
        verified_at = case when excluded.status = 'verified' then now() else v.verified_at end,
        expires_at = excluded.expires_at, updated_at = now();
  perform private.notify(p_user, 'verification_updated',
    case st when 'verified' then 'Verification complete' when 'pending' then 'Verification in progress'
            else 'Verification needs attention' end,
    case p_kind when 'selfie' then 'Selfie check' else 'Identity and age check' end, null);
  return st;
end;
$$;

revoke execute on function private.record_verification(text, uuid, text, text, text, text, boolean, text, text,
                                                       timestamptz, text, uuid, text) from public, anon, authenticated;

create or replace function public.verification_record_result(p_secret text, p_event text, p_user uuid, p_kind text,
                                                  p_status text, p_provider text, p_ref text,
                                                  p_adult boolean default null, p_gender text default null,
                                                  p_last4 text default null, p_expires timestamptz default null)
returns text language plpgsql security definer set search_path = ''
as $$
begin
  if not private.integration_secret_ok('verification', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return private.record_verification(p_event, p_user, p_kind, p_status, p_provider, p_ref, p_adult, p_gender, p_last4,
                                     p_expires, 'webhook', null, null);
end;
$$;

revoke execute on function public.verification_record_result(text, text, uuid, text, text, text, text, boolean, text,
                                                             text, timestamptz) from public;
grant execute on function public.verification_record_result(text, text, uuid, text, text, text, text, boolean, text,
                                                           text, timestamptz) to anon, authenticated;

create or replace function public.admin_record_verification(p_user uuid, p_kind text, p_status text, p_note text,
                                                 p_adult boolean default null, p_gender text default null,
                                                 p_last4 text default null)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  st text;
begin
  perform private.require_role('admin');
  if char_length(coalesce(btrim(p_note), '')) < 5 then
    raise exception 'Record what was checked (at least 5 characters).' using errcode = '22023';
  end if;
  st := private.record_verification('admin:' || gen_random_uuid(), p_user, p_kind, p_status, 'manual_review',
                                    'admin:' || (select auth.uid()), p_adult, p_gender, p_last4, null, 'admin',
                                    (select auth.uid()), p_note);
  perform private.log_action('verification_' || st, 'user', p_user::text, p_note, jsonb_build_object('kind', p_kind));
  return st;
end;
$$;

create or replace function private.enforce_member_verification()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'likes' then
    perform private.require_verified(new.liker_id, false, 'liking profiles');
  elsif tg_table_name = 'messages' then
    perform private.require_verified(new.sender_id, false, 'sending messages');
  end if;
  return new;
end;
$$;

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
                 then array['stream_not_found'] else '{}'::text[] end;
$$;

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
            then array['participant_suspended'] else '{}'::text[] end;
$$;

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

create or replace function public.payouts_claim(p_secret text, p_limit int default 20)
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

create or replace function public.payouts_record_event(p_secret text, p_event text, p_kind text, p_reference text, p_status text,
                                            p_reason text default null, p_creator uuid default null,
                                            p_last4 text default null)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  w public.withdrawal_requests;
  outcome text;
  final_outcome text;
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
  final_outcome := outcome;
  update private.payout_webhook_events e set outcome = final_outcome where e.event_id = p_event;
  return outcome;
end;
$$;

revoke execute on function public.payouts_record_event(text, text, text, text, text, text, uuid, text) from public;
grant execute on function public.payouts_record_event(text, text, text, text, text, text, uuid, text) to anon, authenticated;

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
  entry bigint;
begin
  if not private.integration_secret_ok('payments', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  -- Claim the event id first: a simultaneous duplicate delivery waits on this key, then finds it taken.
  insert into private.payment_webhook_events (event_id, event_type, payment_id, outcome)
  values (p_event, coalesce(p_type, '?'), p_payment, 'pending')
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
      update public.payment_orders set status = 'needs_review', payment_id = p_payment, updated_at = now(),
        note = left(format('Captured %s %s for an order of %s %s', p_amount, p_currency, o.total_paise, o.currency), 300)
      where id = o.id;
      perform private.log_action('payment_amount_mismatch', 'payment_order', o.id::text, 'Captured amount differs',
        jsonb_build_object('captured', p_amount, 'expected', o.total_paise));
      outcome := 'needs_review';
    else
      entry := private.ledger_post(o.user_id, o.tokens + o.bonus_tokens, 'token_purchase', 'payment_order', o.id::text,
                                   'web_payment:' || p_payment);
      update public.payment_orders set status = 'paid', payment_id = p_payment, ledger_entry = entry, paid_at = now(),
        updated_at = now() where id = o.id;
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
    elsif o.status in ('refunded', 'refunded_shortfall') then
      outcome := 'already_refunded';
    elsif o.status <> 'paid' then
      outcome := 'ignored_' || o.status;
    elsif p_amount is distinct from o.total_paise then
      -- Partial refunds have no token rule yet: a person decides.
      update public.payment_orders set status = 'needs_review', updated_at = now(),
        note = left(format('Partial refund of %s on %s', p_amount, o.total_paise), 300) where id = o.id;
      outcome := 'needs_review';
    else
      bal := coalesce((select w.balance from public.token_wallets w where w.user_id = o.user_id), 0);
      back := least(bal, o.tokens + o.bonus_tokens);
      if back > 0 then
        perform private.ledger_post(o.user_id, -back, 'purchase_reversal', 'payment_order', o.id::text,
                                    'web_refund:' || p_payment);
      end if;
      update public.payment_orders
         set status = case when back < o.tokens + o.bonus_tokens then 'refunded_shortfall' else 'refunded' end,
             updated_at = now(), note = format('Reversed %s of %s tokens', back, o.tokens + o.bonus_tokens)
       where id = o.id;
      if back < o.tokens + o.bonus_tokens then
        perform private.log_action('payment_refund_shortfall', 'user', o.user_id::text, 'Tokens already spent',
          jsonb_build_object('granted', o.tokens + o.bonus_tokens, 'reversed', back));
      end if;
      outcome := case when back < o.tokens + o.bonus_tokens then 'refunded_shortfall' else 'refunded' end;
    end if;
  else
    outcome := 'ignored_type';
  end if;
  final_outcome := outcome;
  update private.payment_webhook_events e set outcome = final_outcome where e.event_id = p_event;
  return outcome;
end;
$$;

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
              when x.status = 'refunded_shortfall' then x.credited = x.expected and x.reversed < x.expected
              else x.credited = 0 end
  from (
    select o.id, o.status, (o.tokens + o.bonus_tokens) as expected,
           coalesce((select sum(l.delta) from public.token_ledger l
                     where l.idempotency_key = 'web_payment:' || o.payment_id), 0)::bigint as credited,
           coalesce((select -sum(l.delta) from public.token_ledger l
                     where l.idempotency_key = 'web_refund:' || o.payment_id), 0)::bigint as reversed
    from public.payment_orders o
  ) x;
end;
$$;
