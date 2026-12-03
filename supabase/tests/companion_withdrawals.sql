-- Companion withdrawals (migration 20261203110000): locks, eligibility, reservation, maker-checker approval, the
-- worker's claim/lease/retry/backoff, idempotent provider submission, signed webhook results (paid, failed,
-- duplicate, contradictory), review resolution, cancellation, privacy and reconciliation.
-- Always rolls back. Every result must start with "ok".
do $$
declare
  fixed boolean := to_regprocedure('public.payouts_mark_rejected(text,uuid,text)') is not null;  -- 20261203130000 installed
  sup uuid := gen_random_uuid();
  a1 uuid := gen_random_uuid();
  cm uuid := gen_random_uuid();   -- companion (tester)
  mb uuid := gen_random_uuid();   -- member (tester), never a companion
  r text := ''; t text; n bigint; dt text; e record; ok boolean;
  w1 uuid; w2 uuid; w3 uuid; w4 uuid; x uuid; c record;
  vsecret text := 'Ver1fication_Secret-Ab3dEfGhIjKlMnOpQrStUv';
  psecret text := 'Pay0uts_Secret-Ab3dEfGhIjKlMnOpQrStUvWxYz';
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@payouts.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[sup, a1, cm, mb]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[sup, a1, cm, mb]) u;
  insert into private.user_roles (user_id, role) values (sup, 'super_admin'), (a1, 'admin');
  update public.profiles set is_tester = true where id in (cm, mb);
  perform private.set_integration_secret('verification', vsecret);
  perform private.set_integration_secret('payouts', psecret);
  -- Earnings to withdraw (as if from bookings and gifts).
  perform private.earnings_post(cm, 5000, 0, 0, 'gift_earning', 'gift', 'seed', 'seed-earning-0001');

  -- ===== Owner-level locks =====
  begin
    update public.payout_settings set live_enabled = true;
    r := r || 'FAIL live payouts switched on; ';
  exception when check_violation then r := r || 'ok live payouts are locked off; ';
  end;
  begin
    update public.payout_settings set provider = 'razorpayx';
    r := r || 'FAIL real provider configured; ';
  exception when check_violation then r := r || 'ok only the sandbox payout provider exists; ';
  end;
  begin
    update public.payout_settings set paise_per_token = 50;
    r := r || 'FAIL rate without approval; ';
  exception when check_violation then r := r || 'ok a payout rate cannot exist without an approval reference; ';
  end;
  begin
    update public.financial_flags set withdrawals = true;
    r := r || 'FAIL financial withdrawals flag; ';
  exception when check_violation then r := r || 'ok the platform-wide withdrawals flag stays locked off; ';
  end;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Friendly city guide', 'Pune', 'Baner');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'Identity and age checked');

  -- ===== Eligibility =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  select * into e from public.my_withdrawal_status();
  r := r || case when e.blockers @> array['withdrawals_off', 'no_rate', 'kyc', 'payout_account'] and e.withdrawable = 0
                 then 'ok the companion sees every missing step, and recent earnings are on hold (7 days); '
                 else 'FAIL blockers ' || e.blockers::text || ' ' || e.withdrawable || '; ' end;
  begin
    perform public.request_withdrawal(1000, 'wd-req-00001');
    r := r || 'FAIL withdrew while off; ';
  exception when raise_exception then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt like 'withdrawal:withdrawals_off%' then 'ok withdrawals are refused while switched off; '
                   else 'FAIL detail ' || dt || '; ' end;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_set_payout_sandbox(true, 500, 0);
  begin
    perform public.admin_set_payout_rate(100, 'Board approval BA-2026-12 (test)');
    r := r || 'FAIL admin set the rate; ';
  exception when insufficient_privilege then r := r || 'ok only super admins set the payout rate; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', sup, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_set_payout_rate(100, null);
    r := r || 'FAIL rate without approval; ';
  exception when invalid_parameter_value then r := r || 'ok the rate needs a business approval reference; ';
  end;
  perform public.admin_set_payout_rate(100, 'Board approval BA-2026-12 (test)');
  reset role;
  if fixed then
    perform public.verification_record_result(vsecret, 'evt-gid-payout-01', cm, 'government_id', 'verified', 'vendor_x',
                                            'ref-gid', clock_timestamp(), true, 'female', '1111');
  else
    perform public.verification_record_result(vsecret, 'evt-gid-payout-01', cm, 'government_id', 'verified', 'vendor_x',
                                            'ref-gid', true, 'female', '1111');
  end if;
  begin
    perform public.payouts_record_event('wrong-secret', 'evt-ben-000001', 'beneficiary', 'ben_cm_1', 'verified', null, cm, '4321');
    r := r || 'FAIL webhook without secret; ';
  exception when insufficient_privilege then r := r || 'ok payout events need the payouts secret; ';
  end;
  t := public.payouts_record_event(psecret, 'evt-ben-000001', 'beneficiary', 'ben_cm_1', 'verified', null, cm, '4321');
  r := r || case when t = 'beneficiary_verified' then 'ok the provider verifies the payout account; ' else 'FAIL beneficiary ' || t || '; ' end;
  set local role authenticated;

  -- A member who is not a companion never qualifies.
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.request_withdrawal(1000, 'wd-member-0001');
    r := r || 'FAIL member withdrew; ';
  exception when raise_exception then r := r || 'ok customers can never withdraw; ';
  end;

  -- ===== Request and reservation =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  begin
    perform public.request_withdrawal(100, 'wd-small-0001');
    r := r || 'FAIL below minimum; ';
  exception when raise_exception then r := r || 'ok the minimum withdrawal applies; ';
  end;
  begin
    perform public.request_withdrawal(6000, 'wd-big-00001');
    r := r || 'FAIL more than earned; ';
  exception when raise_exception then r := r || 'ok nobody withdraws more than they have earned; ';
  end;
  w1 := public.request_withdrawal(1000, 'wd-req-00001');
  x := public.request_withdrawal(1000, 'wd-req-00001');
  select * into e from public.my_earnings_summary();
  r := r || case when x = w1 and e.available = 4000 and e.reserved = 1000
                 then 'ok a request reserves the earnings once, even when retried; ' else 'FAIL reserve; ' end;
  begin
    perform public.request_withdrawal(1000, 'wd-req-00002');
    r := r || 'FAIL two open requests; ';
  exception when raise_exception then r := r || 'ok only one withdrawal can be open at a time; ';
  end;
  begin
    select beneficiary_ref into t from public.withdrawal_requests where id = w1;
    r := r || 'FAIL bank reference readable; ';
  exception when insufficient_privilege then r := r || 'ok the bank reference is not readable by the app; ';
  end;
  select amount_paise into n from public.withdrawal_requests where id = w1;
  r := r || case when n = 100000 then 'ok the amount uses the approved rate snapshot (1000 tokens = Rs 1,000); ' else 'FAIL amount; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select count(*) into n from public.withdrawal_requests;
  r := r || case when n = 0 then 'ok others cannot see a companion''s withdrawals; ' else 'FAIL visible; ' end;

  -- ===== Maker-checker approval =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_decide_withdrawal(w1, true, 'Approving myself');
    r := r || 'FAIL companion approved own payout; ';
  exception when insufficient_privilege then r := r || 'ok companions cannot approve payouts; ';
  end;
  reset role;
  begin
    perform public.payouts_claim(psecret, 10);
    select count(*) into n from public.withdrawal_requests where status = 'processing';
    r := r || case when n = 0 then 'ok the worker never takes an unapproved payout; ' else 'FAIL claimed unapproved; ' end;
  end;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_decide_withdrawal(w1, true, 'Checked identity and earnings');
  reset role;

  -- ===== Worker: claim, lease, retry with backoff =====
  select * into c from public.payouts_claim(psecret, 10);
  r := r || case when c.id = w1 and c.idempotency_key = 'payout:' || w1 and c.attempt = 1 and c.beneficiary_ref = 'ben_cm_1'
                 then 'ok the worker claims the approved payout with its idempotency key; ' else 'FAIL claim; ' end;
  select count(*) into n from public.payouts_claim(psecret, 10);
  r := r || case when n = 0 then 'ok a leased payout is not claimed twice; ' else 'FAIL double claim; ' end;
  t := public.payouts_mark_retry(psecret, w1, 'Provider timed out');
  select count(*) into n from public.payouts_claim(psecret, 10);
  r := r || case when t = 'retry' and n = 0 then 'ok a transient failure waits for its backoff; ' else 'FAIL backoff; ' end;
  update public.withdrawal_requests set next_attempt_at = now() - interval '1 second' where id = w1;
  select * into c from public.payouts_claim(psecret, 10);
  r := r || case when c.id = w1 and c.attempt = 2 then 'ok it is retried after the backoff; ' else 'FAIL retry claim; ' end;
  -- A worker that crashed before the provider accepted it: the lease runs out and the payout is claimed again.
  update public.withdrawal_requests set lease_until = now() - interval '1 second' where id = w1;
  select * into c from public.payouts_claim(psecret, 10);
  r := r || case when c.id = w1 and c.attempt = 3 then 'ok an expired lease is recovered; ' else 'FAIL lease recovery; ' end;
  perform public.payouts_mark_submitted(psecret, w1, 'po_test_0001');
  perform public.payouts_mark_submitted(psecret, w1, 'po_test_0001');  -- replay
  select status into t from public.withdrawal_requests where id = w1;
  r := r || case when t = 'submitted' then 'ok submission is recorded once; ' else 'FAIL submitted ' || t || '; ' end;
  update public.withdrawal_requests set lease_until = now() - interval '1 hour' where id = w1;
  select count(*) into n from public.payouts_claim(psecret, 10);
  r := r || case when n = 0 then 'ok a submitted payout is never claimed again; ' else 'FAIL resubmission; ' end;

  -- ===== Signed provider results =====
  t := public.payouts_record_event(psecret, 'evt-po-0001-paid', 'payout', 'po_test_0001', 'paid');
  r := r || case when t = 'paid' then 'ok a paid result settles the payout; ' else 'FAIL paid ' || t || '; ' end;
  t := public.payouts_record_event(psecret, 'evt-po-0001-paid', 'payout', 'po_test_0001', 'paid');
  r := r || case when t = 'duplicate' then 'ok a duplicate delivery changes nothing; ' else 'FAIL duplicate ' || t || '; ' end;
  select outcome into t from private.payout_webhook_events where event_id = 'evt-po-0001-paid';
  r := r || case when t = 'paid' then 'ok each provider event is stored once with its outcome; '
                 else 'FAIL stored outcome ' || coalesce(t, 'none') || '; ' end;
  t := public.payouts_record_event(psecret, 'evt-po-0001-again', 'payout', 'po_test_0001', 'paid');
  r := r || case when t = 'already_paid' then 'ok a second "paid" event is recognised; ' else 'FAIL again ' || t || '; ' end;
  select available, reserved, paid_out into e from public.creator_earnings_accounts where creator_id = cm;
  r := r || case when e.available = 4000 and e.reserved = 0 and e.paid_out = 1000
                 then 'ok paid earnings move from reserved to paid out; ' else 'FAIL balances after paid; ' end;
  t := public.payouts_record_event(psecret, 'evt-unknown-0001', 'payout', 'po_nobody', 'paid');
  r := r || case when t = 'unknown_payout' then 'ok an unknown payout reference changes nothing; ' else 'FAIL unknown; ' end;

  -- A failed payout releases the reservation; a later contradictory "paid" goes to review.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  w2 := public.request_withdrawal(800, 'wd-req-00003');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_decide_withdrawal(w2, true, 'Checked identity and earnings');
  reset role;
  perform public.payouts_claim(psecret, 10);
  perform public.payouts_mark_submitted(psecret, w2, 'po_test_0002');
  t := public.payouts_record_event(psecret, 'evt-po-0002-fail', 'payout', 'po_test_0002', 'failed', 'Account closed');
  select available, reserved into e from public.creator_earnings_accounts where creator_id = cm;
  r := r || case when t = 'failed' and e.available = 4000 and e.reserved = 0
                 then 'ok a failed payout returns the earnings to available; ' else 'FAIL failed ' || t || '; ' end;
  t := public.payouts_record_event(psecret, 'evt-po-0002-paid', 'payout', 'po_test_0002', 'paid');
  select status into dt from public.withdrawal_requests where id = w2;
  r := r || case when t = 'needs_review' and dt = 'needs_review' then 'ok a contradictory result goes to review; '
                 else 'FAIL contradiction ' || t || '; ' end;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_resolve_withdrawal(w2, 'paid', 'Bank says it was paid');
    r := r || 'FAIL marked paid after release; ';
  exception when raise_exception then r := r || 'ok a released payout cannot be marked paid without an adjustment; ';
  end;
  perform public.admin_resolve_withdrawal(w2, 'released', 'Confirmed with the provider: not paid');
  reset role;
  select status into t from public.withdrawal_requests where id = w2;
  r := r || case when t = 'failed' then 'ok review resolution closes the payout; ' else 'FAIL resolve ' || t || '; ' end;

  -- After the last attempt with an unknown outcome the payout goes to review and the earnings STAY reserved (the
  -- provider may have paid); a person then confirms with the provider (20261203130000).
  update public.payout_settings set max_attempts = 1;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  w3 := public.request_withdrawal(700, 'wd-req-00004');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_decide_withdrawal(w3, true, 'Checked identity and earnings');
  reset role;
  perform public.payouts_claim(psecret, 10);
  t := public.payouts_mark_retry(psecret, w3, 'Provider down');
  select available, reserved into e from public.creator_earnings_accounts where creator_id = cm;
  if fixed then
    r := r || case when t = 'needs_review' and e.available = 3300 and e.reserved = 700
                   then 'ok after the last unknown attempt the payout goes to review and the earnings stay reserved; '
                   else 'FAIL give up ' || t || '; ' end;
    set local role authenticated;
    perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
    perform public.admin_resolve_withdrawal(w3, 'released', 'Provider confirms it never paid this payout');
    reset role;
    select available, reserved into e from public.creator_earnings_accounts where creator_id = cm;
    r := r || case when e.available = 4000 and e.reserved = 0
                   then 'ok the earnings return only after a person confirms nothing was paid; '
                   else 'FAIL resolve unknown; ' end;
  else
    -- Before 20261203130000 the last attempt released the earnings (the audit's finding H2).
    r := r || case when t = 'failed' and e.available = 4000 and e.reserved = 0
                   then 'ok (pre-fix version) after the last attempt the payout fails and the earnings return; '
                   else 'FAIL give up ' || t || '; ' end;
  end if;

  -- Rejection and cancellation release too.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  w4 := public.request_withdrawal(600, 'wd-req-00005');
  perform public.cancel_withdrawal(w4);
  x := public.request_withdrawal(600, 'wd-req-00006');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_decide_withdrawal(x, false, 'Earnings under investigation');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  select * into e from public.my_earnings_summary();
  r := r || case when e.available = 4000 and e.reserved = 0 and e.paid_out = 1000
                 then 'ok cancelled and rejected withdrawals release their reservation; ' else 'FAIL release; ' end;

  -- Eligibility is checked again at approval.
  w4 := public.request_withdrawal(600, 'wd-req-00007');
  reset role;
  insert into public.account_suspensions (user_id, reason) values (cm, 'Under investigation');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_decide_withdrawal(w4, true, 'Approving anyway');
    r := r || 'FAIL approved a suspended companion; ';
  exception when raise_exception then r := r || 'ok a suspended companion''s payout cannot be approved; ';
  end;

  -- ===== Reconciliation and records =====
  select bool_and(x.ok) into ok from public.admin_withdrawal_reconciliation() x;
  r := r || case when ok then 'ok reserved and paid-out earnings match the withdrawals; ' else 'FAIL withdrawal reconciliation; ' end;
  -- (The seeded earning has no gift record behind it, so only the per-account check applies here.)
  select bool_and(x.ok) into ok from public.admin_ledger_reconciliation() x where x.check_name = 'earnings_account_balance';
  r := r || case when ok then 'ok every earnings account still matches its ledger; ' else 'FAIL ledger reconciliation; ' end;
  reset role;
  select count(*) into n from public.withdrawal_events where withdrawal_id = w1;
  r := r || case when n >= 7 then 'ok every step of a payout is recorded; ' else 'FAIL events ' || n || '; ' end;
  begin
    update public.withdrawal_events set detail = 'edited';
    r := r || 'FAIL events edited; ';
  exception when others then r := r || 'ok payout events are append-only; ';
  end;
  begin
    update public.withdrawal_requests set status = 'paid' where id = w4;
    r := r || 'FAIL inconsistent status; ';
  exception when check_violation then r := r || 'ok a payout status always matches where its earnings are; ';
  end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
