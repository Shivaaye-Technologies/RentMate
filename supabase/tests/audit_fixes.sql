-- Regressions for the release and security audit fixes (migration 20261203130000): verification event ordering,
-- payout outcomes and eligibility at submission, enforcement on gifts/calls/live/booking chat, payment review
-- resolution with two admins, and gift recipient eligibility. Always rolls back. Every result must start with "ok".
do $$
declare
  sup uuid := gen_random_uuid();
  a1 uuid := gen_random_uuid();
  a2 uuid := gen_random_uuid();
  cm uuid := gen_random_uuid();   -- companion, KYC male
  cf uuid := gen_random_uuid();   -- companion, KYC female
  mb uuid := gen_random_uuid();   -- member, verified
  un uuid := gen_random_uuid();   -- member, not verified
  r text := ''; t text; n bigint; dt text; e record; c record; ok boolean; arr text[];
  w1 uuid; w2 uuid; w3 uuid; w4 uuid; m uuid; v bigint; pv uuid; tv uuid; o1 uuid; o2 uuid; rid bigint; bk uuid;
  vsecret text := 'Ver1fication_Secret-Ab3dEfGhIjKlMnOpQrStUv';
  psecret text := 'Pay0uts_Secret-Ab3dEfGhIjKlMnOpQrStUvWxYz';
  msecret text := 'Paym3nts_Secret-Ab3dEfGhIjKlMnOpQrStUvWxYz';
  t0 timestamptz := clock_timestamp() - interval '1 hour';
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@audit.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[sup, a1, a2, cm, cf, mb, un]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[sup, a1, a2, cm, cf, mb, un]) u;
  insert into private.user_roles (user_id, role) values (sup, 'super_admin'), (a1, 'admin'), (a2, 'admin');
  update public.profiles set is_tester = true where id in (cm, cf, mb, un);
  perform private.set_integration_secret('verification', vsecret);
  perform private.set_integration_secret('payouts', psecret);
  perform private.set_integration_secret('payments', msecret);

  -- ===================== 1. Verification event ordering =====================
  t := public.verification_record_result(vsecret, 'ord-01-verified', cf, 'government_id', 'verified', 'vx', 'sess-1',
                                         t0, true, 'female', '1111');
  t := public.verification_record_result(vsecret, 'ord-02-revoked', cf, 'government_id', 'revoked', 'vx', 'sess-1',
                                         t0 + interval '10 minutes');
  -- The audit's case: an older "verified" delivered late under a new event id.
  t := public.verification_record_result(vsecret, 'ord-03-late-verified', cf, 'government_id', 'verified', 'vx',
                                         'sess-1', t0 + interval '5 minutes', true, 'female', '1111');
  r := r || case when t = 'stale' and not private.is_verified(cf, 'government_id')
                 then 'ok a delayed older "verified" cannot undo a revocation; ' else 'FAIL late verified ' || t || '; ' end;
  -- Even a newer "verified" for the same revoked session is refused: re-verification needs a new session.
  t := public.verification_record_result(vsecret, 'ord-04-newer-same-ref', cf, 'government_id', 'verified', 'vx',
                                         'sess-1', t0 + interval '20 minutes', true, 'female', '1111');
  r := r || case when t = 'contradictory' and not private.is_verified(cf, 'government_id')
                 then 'ok a revoked verification session can never become verified again; ' else 'FAIL same ref ' || t || '; ' end;
  t := public.verification_record_result(vsecret, 'ord-05-equal-time', cf, 'government_id', 'failed', 'vx', 'sess-1',
                                         t0 + interval '10 minutes');
  r := r || case when t = 'contradictory' then 'ok two different decisions at the same time are flagged, not applied; '
                 else 'FAIL equal time ' || t || '; ' end;
  t := public.verification_record_result(vsecret, 'ord-02-revoked', cf, 'government_id', 'revoked', 'vx', 'sess-1',
                                         t0 + interval '10 minutes');
  r := r || case when t = 'duplicate' then 'ok a replayed event is recognised; ' else 'FAIL replay ' || t || '; ' end;
  begin
    perform public.verification_record_result(vsecret, 'ord-06-future', cf, 'selfie', 'verified', 'vx', 'sess-9',
                                              now() + interval '1 hour');
    r := r || 'FAIL future decision accepted; ';
  exception when invalid_parameter_value then r := r || 'ok a decision time in the future is refused; ';
  end;
  begin
    perform public.verification_record_result(vsecret, 'ord-07-ancient', cf, 'selfie', 'verified', 'vx', 'sess-9',
                                              now() - interval '90 days');
    r := r || 'FAIL ancient decision accepted; ';
  exception when invalid_parameter_value then r := r || 'ok a decision time older than 30 days is refused; ';
  end;
  begin
    perform public.verification_record_result(vsecret, 'ord-08-no-time', cf, 'selfie', 'verified', 'vx', 'sess-9', null);
    r := r || 'FAIL missing decision time accepted; ';
  exception when invalid_parameter_value then r := r || 'ok a result without a decision time is refused; ';
  end;
  t := public.verification_record_result(vsecret, 'ord-09-new-session', cf, 'government_id', 'verified', 'vx', 'sess-2',
                                         t0 + interval '30 minutes', true, 'female', '1111');
  r := r || case when t = 'verified' and private.is_verified(cf, 'government_id')
                 then 'ok a newer result from a new session applies; ' else 'FAIL new session ' || t || '; ' end;
  select count(*) into n from private.user_verification_events
  where user_id = cf and kind = 'government_id' and outcome in ('stale', 'contradictory');
  r := r || case when n = 3 then 'ok refused results stay in the event log with their outcome; ' else 'FAIL logged ' || n || '; ' end;

  -- Everyone else verified (male companion, member); "un" stays unverified.
  update auth.users set phone_confirmed_at = now(), email_confirmed_at = now() where id in (cm, cf, mb);
  perform public.verification_record_result(vsecret, 'v-cm-gid', cm, 'government_id', 'verified', 'vx', 'cm-1', t0, true, 'male', '2222');
  perform public.verification_record_result(vsecret, 'v-cm-selfie', cm, 'selfie', 'verified', 'vx', 'cm-2', t0);
  perform public.verification_record_result(vsecret, 'v-cf-selfie', cf, 'selfie', 'verified', 'vx', 'cf-2', t0);
  perform public.verification_record_result(vsecret, 'v-mb-selfie', mb, 'selfie', 'verified', 'vx', 'mb-2', t0);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Museum walks guide', 'Pune', 'Aundh');
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cf, 'Friendly city guide', 'Pune', 'Baner');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'Identity and age checked');
  perform public.admin_review_companion(cf, 'approved', true, 'Identity and age checked');

  -- ===================== 4. Enforcement on gifts, calls, live and booking chat =====================
  v := public.admin_propose_gift('rose', 'Rose', 10, 20, true, null, 'Audit test gift');
  perform public.admin_set_gift_sandbox(true);
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(un, 500, 'audit-grant-un');
  perform public.admin_grant_sandbox_tokens(mb, 500, 'audit-grant-mb');
  perform set_config('request.jwt.claims', json_build_object('sub', a2, 'role', 'authenticated')::text, true);
  perform public.admin_decide_gift(v, true, 'Approved for the audit test');
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cf, 'coffee', 'Coffee and conversation', 'hourly', 900, 100, 60, 180);
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cf, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', un, 'role', 'authenticated')::text, true);
  bk := public.booking_request_with_tokens(
    (select s.id from public.companion_services s where s.companion_id = cf limit 1),
    (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 11 hours') at time zone 'Asia/Kolkata',
    60, 'Cafe Good Luck, FC Road', '', 'audit-book-0001');
  perform set_config('request.jwt.claims', json_build_object('sub', sup, 'role', 'authenticated')::text, true);
  perform public.admin_set_verification_enforced(true, 'Audit regression test');
  reset role;
  insert into public.matches (user_a, user_b) values (least(un, cf), greatest(un, cf)) returning id into m;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', un, 'role', 'authenticated')::text, true);
  begin
    perform public.send_gift('rose', cf, 'match', m, 'audit-gift-un-01');
    r := r || 'FAIL unverified gift; ';
  exception when raise_exception then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt like 'verification:%' then 'ok an unverified member cannot send a gift; ' else 'FAIL gift detail ' || dt || '; ' end;
  end;
  begin
    perform public.call_start(cf, 'voice');
    r := r || 'FAIL unverified call; ';
  exception when others then r := r || 'ok an unverified member cannot start a call; ';
  end;
  reset role;  -- private.watch_problems is internal (live_room_for and live_watch_check call it)
  arr := private.watch_problems(gen_random_uuid(), un, 'IN');
  set local role authenticated;
  r := r || case when 'verification_required' = any (arr) then 'ok an unverified member cannot join a live stream; '
                 else 'FAIL live ' || arr::text || '; ' end;
  arr := public.live_session_check(gen_random_uuid(), 'IN');
  r := r || case when 'verification_required' = any (arr) then 'ok an unverified member cannot join a private session; '
                 else 'FAIL session ' || arr::text || '; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  reset role;
  arr := private.watch_problems(gen_random_uuid(), mb, 'IN');
  set local role authenticated;
  r := r || case when not ('verification_required' = any (arr)) then 'ok verified members are not blocked from live; '
                 else 'FAIL verified member blocked; ' end;
  -- Booking chat: the member's own insert (booking_id, body) is refused while unverified; system messages work.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', un, 'role', 'authenticated')::text, true);
  begin
    insert into public.booking_messages (booking_id, body) values (bk, 'hello');
    r := r || 'FAIL unverified booking message; ';
  exception when raise_exception or insufficient_privilege then
    r := r || 'ok an unverified member cannot write in a booking chat; ';
  end;
  reset role;
  insert into public.booking_messages (booking_id, sender_id, kind, body) values (bk, null, 'system', 'System note');
  r := r || 'ok system booking messages are unaffected; ';

  -- ===================== 6. Gift recipient eligibility =====================
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', sup, 'role', 'authenticated')::text, true);
  perform public.admin_set_premium_rule(true, 'Legal opinion LO-AUDIT (test)');
  reset role;
  insert into public.matches (user_a, user_b) values (least(mb, cm), greatest(mb, cm)) returning id into m;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.send_gift('rose', cm, 'match', m, 'audit-gift-mb-01');
    r := r || 'FAIL gift to ineligible companion; ';
  exception when raise_exception then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'companion:premium' then 'ok no gift (and no earnings) for a companion who cannot work now; '
                   else 'FAIL recipient detail ' || dt || '; ' end;
  end;
  reset role;
  select count(*) into n from public.creator_earnings_ledger where creator_id = cm;
  r := r || case when n = 0 then 'ok the ineligible companion earned nothing; ' else 'FAIL earnings ' || n || '; ' end;
  update public.verification_settings set premium_rule_enabled = false where id = 1;

  -- ===================== 2/3. Payouts =====================
  perform private.earnings_post(cf, 10000, 0, 0, 'gift_earning', 'gift', 'seed', 'audit-seed-cf');
  update public.payout_settings set sandbox_enabled = true, hold_days = 0, min_withdrawal_tokens = 100,
    paise_per_token = 100, rate_approval = 'Audit test rate (not a real rate)', max_attempts = 2;
  perform public.payouts_record_event(psecret, 'ben-cf-0001', 'beneficiary', 'ben_cf_1', 'verified', null, cf, '4321');
  set local role authenticated;

  -- (a) Timeout after the provider accepted: retries keep the key, the outcome stays unknown, nothing is released,
  -- and the provider's delayed success settles it once.
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  w1 := public.request_withdrawal(1000, 'audit-wd-0001');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_decide_withdrawal(w1, true, 'Checked for the audit test');
  reset role;
  select * into c from public.payouts_claim(psecret, 10);
  t := public.payouts_mark_retry(psecret, w1, 'Timeout after 10 s');
  update public.withdrawal_requests set next_attempt_at = now() - interval '1 second' where id = w1;
  select * into c from public.payouts_claim(psecret, 10);
  r := r || case when c.id = w1 and c.idempotency_key = 'payout:' || w1 and c.attempt = 2
                 then 'ok a retry reuses the same provider idempotency key; ' else 'FAIL retry key; ' end;
  t := public.payouts_mark_retry(psecret, w1, 'Timeout after 10 s');
  select available, reserved into e from public.creator_earnings_accounts where creator_id = cf;
  select status into dt from public.withdrawal_requests where id = w1;
  r := r || case when t = 'needs_review' and dt = 'needs_review' and e.reserved = 1000 and e.available = 9000
                 then 'ok an unknown outcome after the last attempt keeps the earnings reserved for review; '
                 else 'FAIL unknown outcome ' || t || '; ' end;
  t := public.payouts_record_event(psecret, 'po-late-0001', 'payout', 'sbx_late_0001', 'paid', null, null, null, 'payout:' || w1);
  select available, reserved, paid_out into e from public.creator_earnings_accounts where creator_id = cf;
  r := r || case when t = 'paid' and e.reserved = 0 and e.paid_out = 1000 and e.available = 9000
                 then 'ok the provider''s delayed success settles the payout once; ' else 'FAIL delayed success ' || t || '; ' end;
  t := public.payouts_record_event(psecret, 'po-late-0001', 'payout', 'sbx_late_0001', 'paid', null, null, null, 'payout:' || w1);
  r := r || case when t = 'duplicate' then 'ok a duplicate success webhook changes nothing; ' else 'FAIL duplicate ' || t || '; ' end;
  t := public.payouts_record_event(psecret, 'po-late-0002', 'payout', 'sbx_late_0001', 'paid');
  r := r || case when t = 'already_paid' then 'ok a second success under a new event id pays nothing more; ' else 'FAIL second success ' || t || '; ' end;

  -- (b) Lost worker lease: claimed again with the same key; a confirmed rejection releases.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  w2 := public.request_withdrawal(500, 'audit-wd-0002');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_decide_withdrawal(w2, true, 'Checked for the audit test');
  reset role;
  perform public.payouts_claim(psecret, 10);
  update public.withdrawal_requests set lease_until = now() - interval '1 second' where id = w2;
  select * into c from public.payouts_claim(psecret, 10);
  r := r || case when c.id = w2 and c.idempotency_key = 'payout:' || w2
                 then 'ok a lost lease is re-claimed with the same provider key; ' else 'FAIL lost lease; ' end;
  t := public.payouts_mark_rejected(psecret, w2, 'Invalid IFSC');
  select available, reserved into e from public.creator_earnings_accounts where creator_id = cf;
  r := r || case when t = 'failed' and e.reserved = 0 and e.available = 9000
                 then 'ok only a confirmed provider rejection returns the earnings; ' else 'FAIL rejection ' || t || '; ' end;
  begin
    perform public.payouts_mark_rejected(psecret, w1, 'late');
    r := r || 'FAIL rejected a paid payout; ';
  exception when raise_exception then r := r || 'ok an accepted or settled payout cannot be marked rejected; ';
  end;

  -- (c) Eligibility re-checked right before sending: suspension, revoked ID, changed bank account.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  w3 := public.request_withdrawal(400, 'audit-wd-0003');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_decide_withdrawal(w3, true, 'Checked for the audit test');
  reset role;
  perform public.payouts_record_event(psecret, 'ben-cf-0002', 'beneficiary', 'ben_cf_2', 'verified', null, cf, '9999');
  select count(*) into n from public.payouts_claim(psecret, 10);
  select status, failure_reason into e from public.withdrawal_requests where id = w3;
  r := r || case when n = 0 and e.status = 'needs_review' and e.failure_reason like '%bank_account_changed%'
                 then 'ok a payout is not sent to a bank account that changed after approval; ' else 'FAIL bank change; ' end;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_resolve_withdrawal(w3, 'released', 'Bank account changed; asked the companion to re-request');
  -- Suspension after approval.
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  w4 := public.request_withdrawal(300, 'audit-wd-0004');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_decide_withdrawal(w4, true, 'Checked for the audit test');
  reset role;
  insert into public.account_suspensions (user_id, reason) values (cf, 'Fraud investigation');
  select count(*) into n from public.payouts_claim(psecret, 10);
  select status, failure_reason into e from public.withdrawal_requests where id = w4;
  r := r || case when n = 0 and e.status = 'needs_review' and e.failure_reason like '%suspended%'
                 then 'ok a companion suspended after approval is not paid; ' else 'FAIL suspension; ' end;
  select reserved into n from public.creator_earnings_accounts where creator_id = cf;
  r := r || case when n = 300 then 'ok their earnings stay reserved for a person to decide; ' else 'FAIL reserved ' || n || '; ' end;
  update public.account_suspensions set lifted_at = now() where user_id = cf;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_resolve_withdrawal(w4, 'released', 'Investigation closed; re-request after review');
  -- Government ID revoked after approval.
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  w4 := public.request_withdrawal(200, 'audit-wd-0005');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_decide_withdrawal(w4, true, 'Checked for the audit test');
  reset role;
  perform public.verification_record_result(vsecret, 'ord-10-revoke-again', cf, 'government_id', 'revoked', 'vx', 'sess-2',
                                            t0 + interval '40 minutes');
  select count(*) into n from public.payouts_claim(psecret, 10);
  select status, failure_reason into e from public.withdrawal_requests where id = w4;
  r := r || case when n = 0 and e.status = 'needs_review' and e.failure_reason like '%kyc%'
                 then 'ok a payout is not sent after the ID is revoked; ' else 'FAIL revoked ID payout; ' end;

  -- ===================== 5. Payment review resolution =====================
  insert into public.financial_config_versions (id, config_type, payload, effective_at, reason, created_by)
  values (gen_random_uuid(), 'token_pricing',
          '{"currency":"INR","tax_inclusive":false,"packages":[{"code":"starter","tokens":100,"price_paise":10000}]}',
          now() - interval '1 hour', 'Audit test pricing', a1) returning id into pv;
  insert into public.financial_config_versions (id, config_type, payload, effective_at, reason, created_by)
  values (gen_random_uuid(), 'tax_rule',
          '{"country_code":"IN","tax_category":"test","tax_name":"Test tax","rate_bps":0,"treatment":"exclusive","tax_review":{"reviewer_name":"Test only"}}',
          now() - interval '1 hour', 'Audit test tax', a1) returning id into tv;
  insert into public.financial_config_approvals (config_id, approver_id, decision) values (pv, a2, 'approved'), (tv, a2, 'approved');
  update public.payment_settings set sandbox_enabled = true;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select order_id into o1 from public.payment_create_order('starter', 'audit-order-0001');
  select order_id into o2 from public.payment_create_order('starter', 'audit-order-0002');
  reset role;
  perform public.payments_attach_provider_order(msecret, o1, 'order_AUDIT0001');
  perform public.payments_attach_provider_order(msecret, o2, 'order_AUDIT0002');
  -- (a) Amount mismatch: two admins, tied to the payment id, credit exactly the order's tokens once.
  perform public.payments_record_event(msecret, 'pay-mm-0001', 'payment.captured', 'pay_AUDIT0001', 'order_AUDIT0001', 9999, 'INR');
  select balance into n from public.token_wallets where user_id = mb;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_propose_payment_resolution(o1, 'credit_tokens', 'pay_AUDIT0001', 'RZP-REC-0001', 'Member tries to credit themselves tokens');
    r := r || 'FAIL member proposed; ';
  exception when insufficient_privilege then r := r || 'ok members cannot resolve payments; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_propose_payment_resolution(o1, 'credit_tokens', 'pay_OTHER0001', 'RZP-REC-0001', 'Wrong payment id for this order here');
    r := r || 'FAIL wrong payment id; ';
  exception when invalid_parameter_value then r := r || 'ok a resolution must name the order''s own payment id; ';
  end;
  rid := public.admin_propose_payment_resolution(o1, 'credit_tokens', 'pay_AUDIT0001', 'RZP-REC-0001',
                                                 'Razorpay settlement report shows 99.99 INR captured; business accepts');
  begin
    perform public.admin_decide_payment_resolution(rid, true, 'self approval');
    r := r || 'FAIL self approval; ';
  exception when insufficient_privilege then r := r || 'ok the proposer cannot approve their own payment resolution; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', a2, 'role', 'authenticated')::text, true);
  t := public.admin_decide_payment_resolution(rid, true, 'Checked the settlement report');
  begin
    perform public.admin_decide_payment_resolution(rid, true, 'again');
    r := r || 'FAIL applied twice; ';
  exception when raise_exception then r := r || 'ok a resolution applies once; ';
  end;
  reset role;
  select balance - n into n from public.token_wallets where user_id = mb;
  select status into dt from public.payment_orders where id = o1;
  r := r || case when t = 'credit_tokens' and n = 100 and dt = 'paid'
                 then 'ok the second admin credits exactly the order''s tokens (100), once; ' else 'FAIL credit ' || n || '; ' end;
  -- (b) Partial refunds on a paid order: recorded, then the refunded share is reversed after review.
  perform public.payments_record_event(msecret, 'pay-ok-0002', 'payment.captured', 'pay_AUDIT0002', 'order_AUDIT0002', 10000, 'INR');
  perform public.payments_record_event(msecret, 'rfnd_AUDIT0001', 'refund.processed', 'pay_AUDIT0002', null, 2500, 'INR');
  perform public.payments_record_event(msecret, 'rfnd_AUDIT0002', 'refund.processed', 'pay_AUDIT0002', null, 2500, 'INR');
  select refunded_paise, status into e from public.payment_orders where id = o2;
  r := r || case when e.refunded_paise = 5000 and e.status = 'needs_review'
                 then 'ok two separate partial refunds are both recorded (5,000 of 10,000); ' else 'FAIL partial ' || e.refunded_paise || '; ' end;
  select balance into n from public.token_wallets where user_id = mb;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_propose_payment_resolution(o2, 'close_no_tokens', 'pay_AUDIT0002', 'RZP-REC-0002', 'Close without reversing anything at all');
    r := r || 'FAIL closed a credited order; ';
  exception when raise_exception then r := r || 'ok a credited order cannot be closed without reversing the refunded share; ';
  end;
  rid := public.admin_propose_payment_resolution(o2, 'reverse_refunded', 'pay_AUDIT0002', 'RZP-REC-0002',
                                                 'Two partial refunds of 25.00 INR each in the Razorpay dashboard');
  perform set_config('request.jwt.claims', json_build_object('sub', a2, 'role', 'authenticated')::text, true);
  perform public.admin_decide_payment_resolution(rid, true, 'Matches the dashboard');
  select bool_and(x.ok) into ok from public.admin_payment_reconciliation() x;
  reset role;
  select n - balance into n from public.token_wallets where user_id = mb;
  select status into dt from public.payment_orders where id = o2;
  r := r || case when n = 50 and dt = 'partially_refunded' and ok
                 then 'ok the refunded share (50 of 100 tokens) is reversed and the orders reconcile; '
                 else 'FAIL reverse ' || n || ' ' || dt || '; ' end;
  begin
    update public.payment_resolutions set evidence = 'edited after the fact for the test' where id = rid;
    r := r || 'FAIL resolution edited; ';
  exception when insufficient_privilege then r := r || 'ok applied resolutions cannot be edited; ';
  end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
