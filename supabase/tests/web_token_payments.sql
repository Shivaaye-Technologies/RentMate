-- Web token purchases (migration 20261203120000): locks, prices from the approved configuration only (inclusive and
-- exclusive tax, rounding), snapshots, idempotent orders, the API secret, signed-event crediting once per payment,
-- amount mismatches, failures, refunds with shortfall, privacy and reconciliation.
-- Always rolls back. Every result must start with "ok".
do $$
declare
  fixed boolean := to_regprocedure('public.payouts_mark_rejected(text,uuid,text)') is not null;  -- 20261203130000 installed
  a1 uuid := gen_random_uuid();
  a2 uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();   -- member (tester)
  pl uuid := gen_random_uuid();   -- member, not a tester
  r text := ''; t text; n bigint; bal0 bigint; bal bigint; ok boolean; e record;
  pv uuid; tv uuid; pv2 uuid; tv2 uuid; o1 uuid; o2 uuid; o3 uuid;
  psecret text := 'Paym3nts_Secret-Ab3dEfGhIjKlMnOpQrStUvWxYz';
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@pay.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[a1, a2, mb, pl]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[a1, a2, mb, pl]) u;
  insert into private.user_roles (user_id, role) values (a1, 'admin'), (a2, 'admin');
  update public.profiles set is_tester = true where id = mb;
  perform private.set_integration_secret('payments', psecret);

  -- ===== Owner-level locks =====
  begin
    update public.payment_settings set live_enabled = true;
    r := r || 'FAIL live payments switched on; ';
  exception when check_violation then r := r || 'ok live payments are locked off; ';
  end;
  begin
    update public.financial_flags set token_purchases = true;
    r := r || 'FAIL token purchases flag; ';
  exception when check_violation then r := r || 'ok the platform-wide purchases flag stays locked off; ';
  end;

  -- ===== No approved prices: nothing on sale =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_set_payment_sandbox(true);
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select count(*) into n from public.payment_packages();
  r := r || case when n = 0 then 'ok without approved prices and tax nothing is on sale; ' else 'FAIL packages; ' end;
  begin
    perform public.payment_create_order('starter', 'order-req-0001');
    r := r || 'FAIL order without prices; ';
  exception when raise_exception then r := r || 'ok no order without approved prices; ';
  end;

  -- Approved (two-person) pricing and tax, already effective. Tax-exclusive 18% (a test value, not advice).
  reset role;
  insert into public.financial_config_versions (id, config_type, payload, effective_at, reason, created_by)
  values (gen_random_uuid(), 'token_pricing',
          '{"currency":"INR","tax_inclusive":false,"packages":[{"code":"starter","tokens":100,"price_paise":9900},{"code":"plus","tokens":500,"price_paise":44999,"bonus_tokens":50}]}',
          now() - interval '1 hour', 'Test pricing for payments', a1) returning id into pv;
  insert into public.financial_config_versions (id, config_type, payload, effective_at, reason, created_by)
  values (gen_random_uuid(), 'tax_rule',
          '{"country_code":"IN","tax_category":"test","tax_name":"Test tax","rate_bps":1800,"treatment":"exclusive","tax_review":{"reviewer_name":"Test only"}}',
          now() - interval '1 hour', 'Test tax for payments', a1) returning id into tv;
  insert into public.financial_config_approvals (config_id, approver_id, decision) values (pv, a2, 'approved'), (tv, a2, 'approved');
  -- An unapproved, newer pricing version must be ignored.
  insert into public.financial_config_versions (config_type, payload, effective_at, reason, created_by)
  values ('token_pricing', '{"currency":"INR","tax_inclusive":false,"packages":[{"code":"starter","tokens":100,"price_paise":1}]}',
          now() - interval '1 minute', 'Unapproved cheaper price', a1);
  set local role authenticated;

  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select total_paise into n from public.payment_packages() where code = 'starter';
  r := r || case when n = 11682 then 'ok exclusive tax is added from the approved rule (9,900 + 18% = 11,682); '
                 else 'FAIL starter total ' || coalesce(n, -1) || '; ' end;
  select * into e from public.payment_create_order('plus', 'order-req-0002');
  o1 := e.order_id;
  r := r || case when e.total_paise = 53099 and e.tokens = 550 and e.currency = 'INR'
                 then 'ok the order is priced on the server, bonus included (44,999 + 8,100 tax rounded = 53,099); '
                 else 'FAIL order ' || e.total_paise || ' ' || e.tokens || '; ' end;
  select order_id into o2 from public.payment_create_order('plus', 'order-req-0002');
  r := r || case when o2 = o1 then 'ok a retried order request returns the same order; ' else 'FAIL duplicate order; ' end;
  begin
    perform public.payment_create_order('free', 'order-req-0003');
    r := r || 'FAIL unknown package; ';
  exception when raise_exception then r := r || 'ok only approved packages can be ordered; ';
  end;
  begin
    select note into t from public.payment_orders where id = o1;
    r := r || 'FAIL internal note readable; ';
  exception when insufficient_privilege then r := r || 'ok members see their order but not internal fields; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', pl, 'role', 'authenticated')::text, true);
  begin
    perform public.payment_create_order('starter', 'order-req-0004');
    r := r || 'FAIL non-tester bought; ';
  exception when raise_exception then r := r || 'ok test purchases are for test accounts only; ';
  end;
  select count(*) into n from public.payment_orders;
  r := r || case when n = 0 then 'ok members cannot see other people''s orders; ' else 'FAIL orders visible; ' end;
  reset role;
  select count(*) into n from public.financial_transaction_snapshots
  where source_reference = 'payment_order:' || o1 and total_paise = 53099 and pricing_config_id = pv and tax_config_id = tv;
  r := r || case when n = 1 then 'ok each order keeps an immutable price and tax snapshot; ' else 'FAIL snapshot; ' end;

  -- ===== Provider order (API secret) =====
  begin
    perform public.payments_attach_provider_order('wrong-secret', o1, 'order_TEST0001');
    r := r || 'FAIL attach without secret; ';
  exception when insufficient_privilege then r := r || 'ok only the API (payments secret) attaches provider orders; ';
  end;
  select total_paise into n from public.payments_order_for_provider(psecret, o1, mb);
  r := r || case when n = 53099 then 'ok the API reads the amount from the database; ' else 'FAIL amount for provider; ' end;
  select count(*) into n from public.payments_order_for_provider(psecret, o1, pl);
  r := r || case when n = 0 then 'ok an order is only found for its own member; ' else 'FAIL other member order; ' end;
  perform public.payments_attach_provider_order(psecret, o1, 'order_TEST0001');
  perform public.payments_attach_provider_order(psecret, o1, 'order_TEST0001');  -- replay

  -- ===== Signed events =====
  select balance into bal0 from public.token_wallets where user_id = mb;
  t := public.payments_record_event(psecret, 'evt_mismatch_0001', 'payment.captured', 'pay_WRONG0001', 'order_TEST0001', 100, 'INR');
  select status into e from public.payment_orders where id = o1;
  select balance into bal from public.token_wallets where user_id = mb;
  r := r || case when t = 'needs_review' and bal = bal0 then 'ok a captured amount that differs from the order credits nothing; '
                 else 'FAIL mismatch ' || t || '; ' end;
  -- A clean order for the capture path.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select order_id into o2 from public.payment_create_order('starter', 'order-req-0005');
  reset role;
  perform public.payments_attach_provider_order(psecret, o2, 'order_TEST0002');
  t := public.payments_record_event(psecret, 'evt_cap_0002', 'payment.captured', 'pay_TEST0002', 'order_TEST0002', 11682, 'INR');
  select balance into bal from public.token_wallets where user_id = mb;
  r := r || case when t = 'credited' and bal = bal0 + 100 then 'ok a signed capture credits the tokens; ' else 'FAIL capture ' || t || '; ' end;
  t := public.payments_record_event(psecret, 'evt_cap_0002', 'payment.captured', 'pay_TEST0002', 'order_TEST0002', 11682, 'INR');
  r := r || case when t = 'duplicate' then 'ok a duplicate delivery changes nothing; ' else 'FAIL duplicate ' || t || '; ' end;
  t := public.payments_record_event(psecret, 'evt_cap_0002b', 'payment.captured', 'pay_TEST0002', 'order_TEST0002', 11682, 'INR');
  select balance into bal from public.token_wallets where user_id = mb;
  r := r || case when t = 'already_paid' and bal = bal0 + 100 then 'ok the same payment under a new event id credits once; '
                 else 'FAIL recredit ' || t || '; ' end;
  t := public.payments_record_event(psecret, 'evt_unknown_0001', 'payment.captured', 'pay_X0001', 'order_NOPE', 11682, 'INR');
  r := r || case when t = 'unknown_order' then 'ok an unknown order credits nothing; ' else 'FAIL unknown ' || t || '; ' end;
  t := public.payments_record_event(psecret, 'evt_fail_0002', 'payment.failed', 'pay_TEST0002', 'order_TEST0002', 11682, 'INR');
  r := r || case when t = 'ignored_paid' then 'ok a late failure cannot undo a paid order; ' else 'FAIL late failure ' || t || '; ' end;

  -- ===== Refunds =====
  -- A partial refund (here on the order already under review) is recorded and left to a person.
  t := public.payments_record_event(psecret, 'evt_ref_part_0001', 'refund.processed', 'pay_WRONG0001', null, 50, 'INR');
  r := r || case when t = case when fixed then 'needs_review' else 'ignored_needs_review' end
                 then 'ok a partial refund goes to a person; ' else 'FAIL partial ' || t || '; ' end;
  t := public.payments_record_event(psecret, 'evt_ref_0002', 'refund.processed', 'pay_TEST0002', null, 11682, 'INR');
  select balance into bal from public.token_wallets where user_id = mb;
  r := r || case when t = 'refunded' and bal = bal0 then 'ok a full refund takes the tokens back; ' else 'FAIL refund ' || t || '; ' end;
  -- Spent tokens: the refund reverses what is left and records the shortfall.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select order_id into o3 from public.payment_create_order('starter', 'order-req-0006');
  reset role;
  perform public.payments_attach_provider_order(psecret, o3, 'order_TEST0003');
  perform public.payments_record_event(psecret, 'evt_cap_0003', 'payment.captured', 'pay_TEST0003', 'order_TEST0003', 11682, 'INR');
  perform private.ledger_post(mb, -(bal0 + 60), 'like', 'test', 'spend', 'spend-before-refund-01');
  t := public.payments_record_event(psecret, 'evt_ref_0003', 'refund.processed', 'pay_TEST0003', null, 11682, 'INR');
  select balance into bal from public.token_wallets where user_id = mb;
  r := r || case when t = 'refunded_shortfall' and bal = 0 then 'ok a refund after spending reverses what is left and flags the rest; '
                 else 'FAIL shortfall ' || t || ' ' || bal || '; ' end;

  -- ===== Reconciliation =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  select bool_and(x.ok) into ok from public.admin_payment_reconciliation() x;
  r := r || case when ok then 'ok every order credited and reversed exactly what it should; ' else 'FAIL reconciliation; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_payment_reconciliation();
    r := r || 'FAIL member reconciliation; ';
  exception when insufficient_privilege then r := r || 'ok payment reconciliation is for staff only; ';
  end;
  reset role;
  select count(*) into n from public.notifications where user_id = mb and kind = 'payment_updated';
  r := r || case when n = 2 then 'ok each credit notifies the member once (generic text); ' else 'FAIL notifications ' || n || '; ' end;

  -- Inclusive pricing: tax is taken out of the price.
  insert into public.financial_config_versions (config_type, payload, effective_at, reason, created_by)
  values ('token_pricing', '{"currency":"INR","tax_inclusive":true,"packages":[{"code":"starter","tokens":100,"price_paise":11800}]}',
          now() - interval '30 minutes', 'Inclusive test pricing', a1) returning id into pv2;
  insert into public.financial_config_versions (config_type, payload, effective_at, reason, created_by)
  values ('tax_rule', '{"country_code":"IN","tax_category":"test","tax_name":"Test tax","rate_bps":1800,"treatment":"inclusive","tax_review":{"reviewer_name":"Test only"}}',
          now() - interval '30 minutes', 'Inclusive test tax', a1) returning id into tv2;
  insert into public.financial_config_approvals (config_id, approver_id, decision) values (pv2, a2, 'approved'), (tv2, a2, 'approved');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select * into e from public.payment_create_order('starter', 'order-req-0007');
  reset role;
  select subtotal_paise || '+' || tax_paise into t from public.payment_orders where id = e.order_id;
  r := r || case when e.total_paise = 11800 and t = '10000+1800' then 'ok inclusive tax is taken out of the price (11,800 = 10,000 + 1,800); '
                 else 'FAIL inclusive ' || t || '; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
