-- Web token purchases through Razorpay (test mode first; RENTMATE_WEB_REMAINING_WORK.md §4; F-10, F-24).
--
--   order    a member picks a package; the database prices it from the ACTIVE APPROVED token pricing and tax rule
--            (two-person approved, effective-dated; nothing is hard-coded) and stores an immutable snapshot. The
--            browser never sends an amount.
--   provider the API creates the Razorpay order for exactly that amount and attaches its order id.
--   capture  only Razorpay's signed webhook (verified by the API) credits tokens: once per payment, only when the
--            amount and currency match the order. The browser's checkout "success" is never trusted.
--   refund   a refund reverses the tokens still in the wallet; a shortfall is marked and logged for staff.
-- Locked off: payment_settings.live_enabled (constraint). The API also refuses any Razorpay key that is not a test
-- key, and financial_flags.token_purchases stays locked. Test purchases work only for tester accounts.

create table public.payment_settings (
  id smallint primary key default 1 check (id = 1),
  sandbox_enabled boolean not null default false,
  live_enabled boolean not null default false,
  provider text not null default 'razorpay' check (provider in ('razorpay')),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint live_payments_off check (not live_enabled)
);
insert into public.payment_settings (id) values (1);
alter table public.payment_settings enable row level security;
revoke all on public.payment_settings from public, anon, authenticated;

-- The approved configuration in force now (latest approved version already effective).
create function private.active_financial_config(p_type text)
returns public.financial_config_versions language sql stable security definer set search_path = ''
as $$
  select v.* from public.financial_config_versions v
  join public.financial_config_approvals a on a.config_id = v.id and a.decision = 'approved'
  where v.config_type = p_type and v.effective_at <= now()
  order by v.effective_at desc, v.created_at desc limit 1;
$$;
revoke execute on function private.active_financial_config(text) from public, anon, authenticated;

create table public.payment_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  package_code text not null,
  tokens bigint not null check (tokens > 0),
  bonus_tokens bigint not null default 0 check (bonus_tokens >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  subtotal_paise bigint not null check (subtotal_paise >= 0),
  tax_paise bigint not null check (tax_paise >= 0),
  total_paise bigint not null check (total_paise > 0),
  pricing_config_id uuid not null references public.financial_config_versions (id),
  tax_config_id uuid not null references public.financial_config_versions (id),
  provider text not null default 'razorpay' check (provider in ('razorpay')),
  provider_order_id text unique check (provider_order_id is null or provider_order_id ~ '^[A-Za-z0-9_]{3,64}$'),
  payment_id text unique check (payment_id is null or payment_id ~ '^[A-Za-z0-9_]{3,64}$'),
  status text not null default 'created' check (status in ('created', 'pending', 'paid', 'failed', 'refunded',
                                                           'refunded_shortfall', 'needs_review')),
  ledger_entry bigint,
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 160),
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz,
  constraint total_adds_up check (subtotal_paise + tax_paise = total_paise),
  constraint paid_has_payment check (status not in ('paid', 'refunded', 'refunded_shortfall') or payment_id is not null)
);
create index payment_orders_user on public.payment_orders (user_id, created_at desc);
alter table public.payment_orders enable row level security;
revoke all on public.payment_orders from public, anon, authenticated;
grant select (id, user_id, package_code, tokens, bonus_tokens, currency, total_paise, status, created_at, paid_at)
  on public.payment_orders to authenticated;
create policy own_orders on public.payment_orders for select to authenticated using (user_id = (select auth.uid()));

create table private.payment_webhook_events (
  event_id text primary key check (char_length(event_id) between 8 and 200),
  event_type text not null,
  payment_id text,
  outcome text not null,
  received_at timestamptz not null default now()
);
revoke all on private.payment_webhook_events from public, anon, authenticated;

alter table public.financial_transaction_snapshots drop constraint financial_transaction_snapshots_source_type_check;
alter table public.financial_transaction_snapshots add constraint financial_transaction_snapshots_source_type_check
  check (source_type in ('token_purchase', 'refund', 'earning', 'adjustment', 'web_token_order'));

-- ---------- Members ----------
-- Packages on sale now, priced from the approved configuration (empty when either is missing).
create function public.payment_packages()
returns table (code text, tokens bigint, bonus_tokens bigint, total_paise bigint, currency text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  p public.financial_config_versions := private.active_financial_config('token_pricing');
  t public.financial_config_versions := private.active_financial_config('tax_rule');
  rate bigint;
begin
  if p.id is null or t.id is null then return; end if;
  if (p.payload->>'tax_inclusive')::boolean is distinct from ((t.payload->>'treatment') = 'inclusive') then return; end if;
  rate := (t.payload->>'rate_bps')::bigint;
  return query
  select x.item->>'code', (x.item->>'tokens')::bigint, coalesce((x.item->>'bonus_tokens')::bigint, 0),
         case when (p.payload->>'tax_inclusive')::boolean then (x.item->>'price_paise')::bigint
              else (x.item->>'price_paise')::bigint + ((x.item->>'price_paise')::bigint * rate + 5000) / 10000 end,
         p.payload->>'currency'
  from jsonb_array_elements(p.payload->'packages') x(item)
  order by (x.item->>'price_paise')::bigint;
end;
$$;
revoke execute on function public.payment_packages() from public, anon;
grant execute on function public.payment_packages() to authenticated;

create function public.payment_create_order(p_package text, p_idem text)
returns table (order_id uuid, total_paise bigint, currency text, tokens bigint)
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  p public.financial_config_versions := private.active_financial_config('token_pricing');
  t public.financial_config_versions := private.active_financial_config('tax_rule');
  item jsonb;
  prior public.payment_orders;
  price bigint;
  rate bigint;
  sub bigint;
  tax bigint;
  oid uuid := gen_random_uuid();
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if char_length(coalesce(p_idem, '')) not between 8 and 160 then
    raise exception 'Missing request key.' using errcode = '22023';
  end if;
  select * into prior from public.payment_orders o where o.idempotency_key = 'order:' || me || ':' || p_idem;
  if prior.id is not null then
    if prior.package_code <> p_package then
      raise exception 'This request key was already used for a different package.' using errcode = '23505';
    end if;
    return query select prior.id, prior.total_paise, prior.currency, prior.tokens + prior.bonus_tokens;
    return;
  end if;
  if not (select s.sandbox_enabled from public.payment_settings s where s.id = 1) then
    raise exception 'Token purchases are not available yet.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles pr where pr.id = me and pr.is_tester) then
    raise exception 'Token purchases are in testing and only work for test accounts.' using errcode = 'P0001';
  end if;
  if private.is_suspended(me) then
    raise exception 'Purchases are not available for this account.' using errcode = 'P0001';
  end if;
  if p.id is null or t.id is null then
    raise exception 'Token prices or tax are not approved yet.' using errcode = 'P0001';
  end if;
  if (p.payload->>'tax_inclusive')::boolean is distinct from ((t.payload->>'treatment') = 'inclusive') then
    raise exception 'The approved pricing and tax rule disagree (inclusive vs exclusive). Ask an admin to fix them.'
      using errcode = 'P0001';
  end if;
  select x.item into item from jsonb_array_elements(p.payload->'packages') x(item) where x.item->>'code' = p_package;
  if item is null then raise exception 'This package is not on sale.' using errcode = 'P0001'; end if;
  price := (item->>'price_paise')::bigint;
  rate := (t.payload->>'rate_bps')::bigint;
  if (p.payload->>'tax_inclusive')::boolean then
    -- Tax included in the price: tax = price - price / (1 + rate), rounded half up.
    sub := (price * 10000 + (10000 + rate) / 2) / (10000 + rate);
    tax := price - sub;
  else
    sub := price;
    tax := (price * rate + 5000) / 10000;
  end if;
  insert into public.payment_orders (id, user_id, package_code, tokens, bonus_tokens, currency, subtotal_paise,
                                     tax_paise, total_paise, pricing_config_id, tax_config_id, idempotency_key)
  values (oid, me, p_package, (item->>'tokens')::bigint, coalesce((item->>'bonus_tokens')::bigint, 0),
          p.payload->>'currency', sub, tax, sub + tax, p.id, t.id, 'order:' || me || ':' || p_idem);
  insert into public.financial_transaction_snapshots (user_id, source_type, source_reference, pricing_config_id,
                                                      tax_config_id, currency, token_quantity, subtotal_paise, tax_paise,
                                                      total_paise, pricing_snapshot, tax_snapshot, idempotency_key)
  values (me, 'web_token_order', 'payment_order:' || oid, p.id, t.id, p.payload->>'currency',
          (item->>'tokens')::bigint + coalesce((item->>'bonus_tokens')::bigint, 0), sub, tax, sub + tax, item,
          t.payload - 'tax_review', 'web_order:' || oid);
  return query select oid, sub + tax, p.payload->>'currency',
                      (item->>'tokens')::bigint + coalesce((item->>'bonus_tokens')::bigint, 0);
end;
$$;
revoke execute on function public.payment_create_order(text, text) from public, anon;
grant execute on function public.payment_create_order(text, text) to authenticated;

-- ---------- API ('payments' integration secret) ----------
-- What the API needs to create the provider order: the amount comes from the database, never from the browser.
create function public.payments_order_for_provider(p_secret text, p_order uuid, p_user uuid)
returns table (total_paise bigint, currency text, status text, provider_order_id text)
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.integration_secret_ok('payments', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query select o.total_paise, o.currency, o.status, o.provider_order_id from public.payment_orders o
               where o.id = p_order and o.user_id = p_user;
end;
$$;
revoke execute on function public.payments_order_for_provider(text, uuid, uuid) from public;
grant execute on function public.payments_order_for_provider(text, uuid, uuid) to anon, authenticated;

create function public.payments_attach_provider_order(p_secret text, p_order uuid, p_provider_order text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  o public.payment_orders;
begin
  if not private.integration_secret_ok('payments', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into o from public.payment_orders where id = p_order for update;
  if o.id is null then raise exception 'Order not found.' using errcode = 'P0001'; end if;
  if o.provider_order_id = p_provider_order then return; end if;  -- replay
  if o.provider_order_id is not null or o.status <> 'created' then
    raise exception 'This order already has a provider order.' using errcode = 'P0001';
  end if;
  update public.payment_orders set provider_order_id = p_provider_order, status = 'pending', updated_at = now()
  where id = p_order;
end;
$$;
revoke execute on function public.payments_attach_provider_order(text, uuid, text) from public;
grant execute on function public.payments_attach_provider_order(text, uuid, text) to anon, authenticated;

-- Razorpay's signed events (the API verified X-Razorpay-Signature). Each event id once.
create function public.payments_record_event(p_secret text, p_event text, p_type text, p_payment text,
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
revoke execute on function public.payments_record_event(text, text, text, text, text, bigint, text) from public;
grant execute on function public.payments_record_event(text, text, text, text, text, bigint, text) to anon, authenticated;

-- ---------- Admin ----------
create function public.admin_set_payment_sandbox(p_enabled boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_role('admin');
  update public.payment_settings set sandbox_enabled = p_enabled, updated_by = (select auth.uid()), updated_at = now()
  where id = 1;
  perform private.log_action(case when p_enabled then 'payment_sandbox_on' else 'payment_sandbox_off' end,
    'settings', 'payments', null);
end;
$$;
revoke execute on function public.admin_set_payment_sandbox(boolean) from public, anon;
grant execute on function public.admin_set_payment_sandbox(boolean) to authenticated;

create function public.admin_list_payment_orders(p_status text default null)
returns table (id uuid, user_id uuid, package_code text, tokens bigint, total_paise bigint, currency text,
               status text, provider_order_id text, payment_id text, note text, created_at timestamptz,
               paid_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query select o.id, o.user_id, o.package_code, o.tokens + o.bonus_tokens, o.total_paise, o.currency, o.status,
                      o.provider_order_id, o.payment_id, o.note, o.created_at, o.paid_at
               from public.payment_orders o where p_status is null or o.status = p_status
               order by o.created_at desc limit 500;
end;
$$;
revoke execute on function public.admin_list_payment_orders(text) from public, anon;
grant execute on function public.admin_list_payment_orders(text) to authenticated;

-- Every paid order credited exactly its tokens once; refunds reversed at most that.
create function public.admin_payment_reconciliation()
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
revoke execute on function public.admin_payment_reconciliation() from public, anon;
grant execute on function public.admin_payment_reconciliation() to authenticated;
