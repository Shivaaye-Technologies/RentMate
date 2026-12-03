-- Concurrency hardening for 20261203100000 (gifts) and 20261203110000 (withdrawals). Forward-only; replaces three
-- functions with the same signatures, grants unchanged. Found while adding real-PostgreSQL race tests:
--   * send_gift and request_withdrawal checked their request key before taking the lock, so a simultaneous retry with
--     the same key raised an error instead of returning the first result (money was never moved twice: the ledger
--     keys are idempotent). Both now check again after the lock.
--   * payouts_record_event recorded the event id last, so a simultaneous duplicate delivery failed on the primary key
--     (the payout itself was settled once). It now claims the event id first; the duplicate gets 'duplicate'.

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

create or replace function public.request_withdrawal(p_tokens bigint, p_idem text)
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
  -- A simultaneous retry waited for the lock above: it now sees the first request and returns it.
  select * into prior from public.withdrawal_requests where idempotency_key = 'withdrawal:' || me || ':' || p_idem;
  if prior.id is not null then
    if prior.tokens <> p_tokens then
      raise exception 'This request key was already used for a different withdrawal.' using errcode = '23505';
    end if;
    return prior.id;
  end if;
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
