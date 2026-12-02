-- Companion earnings ledger, platform revenue ledger and gifts (migration 20261203100000): settlement and reversal
-- feed both ledgers once; gifts are catalogue purchases with two-person-approved prices, snapshots, caps, context,
-- block and idempotency checks; earnings are not spendable; reversals refund once; reconciliation balances.
-- Always rolls back. Every result must start with "ok".
do $$
declare
  a1 uuid := gen_random_uuid();   -- admin 1
  a2 uuid := gen_random_uuid();   -- admin 2
  cm uuid := gen_random_uuid();   -- companion (tester)
  mb uuid := gen_random_uuid();   -- member (tester)
  st uuid := gen_random_uuid();   -- stranger (tester), no shared context
  r text := ''; t text; n bigint; bal0 bigint; bal bigint; e record; ok boolean;
  base timestamptz; svc uuid; b1 uuid; b2 uuid; m uuid; v1 bigint; v2 bigint; g1 uuid; g2 uuid; g3 uuid;
  earned bigint; comm bigint; eb1 bigint;
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@gifts.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[a1, a2, cm, mb, st]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[a1, a2, cm, mb, st]) u;
  insert into private.user_roles (user_id, role) values (a1, 'admin'), (a2, 'admin');
  update public.profiles set is_tester = true where id in (cm, mb, st);
  base := (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 11 hours') at time zone 'Asia/Kolkata';

  -- ===== Owner-level locks =====
  begin
    update public.gift_settings set live_enabled = true;
    r := r || 'FAIL live gifts switched on; ';
  exception when check_violation then r := r || 'ok live gifts are locked off; ';
  end;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Friendly city guide', 'Pune', 'Baner');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'Identity and age checked');
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(mb, 2000, 'grant-gifts-mb-1');
  perform public.admin_grant_sandbox_tokens(st, 500, 'grant-gifts-st-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;

  -- ===== Booking settlement feeds both ledgers =====
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, base, 60, 'Cafe Good Luck, FC Road', '', 'gifts-book-0001');
  b2 := public.booking_request_with_tokens(svc, base + interval '3 hours', 60, 'Cafe Good Luck, FC Road', '', 'gifts-book-0002');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  perform public.booking_respond(b1, 'accept', null);
  perform public.booking_respond(b2, 'accept', null);
  reset role;
  update public.bookings set starts_at = now() - interval '6 hours', ends_at = now() - interval '5 hours' where id = b1;
  update public.bookings set starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' where id = b2;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  perform public.booking_complete(b1);
  perform public.booking_complete(b2);
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  perform public.booking_complete(b1);
  perform public.booking_complete(b2);
  reset role;
  select coalesce(sum(tokens), 0) into earned from public.creator_booking_earnings where booking_id in (b1, b2);
  select coalesce(sum(commission_tokens), 0) into comm from public.platform_commission_entries where booking_id in (b1, b2);
  select available into n from public.creator_earnings_accounts where creator_id = cm;
  r := r || case when earned > 0 and n = earned then 'ok settled booking earnings land in the companion''s ledger; '
                 else 'FAIL earnings ' || coalesce(n, -1) || ' vs ' || earned || '; ' end;
  select coalesce(sum(tokens), 0) into n from public.platform_revenue_ledger where source_type = 'booking';
  r := r || case when n = comm then 'ok booking commission lands in platform revenue; ' else 'FAIL revenue ' || n || '; ' end;

  -- A reversal after settlement takes the earnings and commission back.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  perform public.booking_dispute(b2, 'The companion never arrived at the cafe.');
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_decide_settled_dispute(b2, 'reverse', 'Companion did not attend');
  reset role;
  select available into n from public.creator_earnings_accounts where creator_id = cm;
  select tokens into eb1 from public.creator_booking_earnings where booking_id = b1;
  r := r || case when n = eb1 then 'ok a reversed booking''s earnings are clawed back; ' else 'FAIL after reversal ' || n || '; ' end;

  -- ===== Gift catalogue: two-person approval =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  v1 := public.admin_propose_gift('rose', 'Rose', 100, 20, true, null, 'First gift for the sandbox');
  begin
    perform public.admin_decide_gift(v1, true, 'self approval');
    r := r || 'FAIL self approval; ';
  exception when insufficient_privilege then r := r || 'ok the proposer cannot approve their own gift price; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select count(*) into n from public.gift_catalog();
  r := r || case when n = 0 then 'ok an unapproved gift is not offered; ' else 'FAIL unapproved offered; ' end;
  begin
    perform public.admin_propose_gift('hack', 'Hack', 1, 0, true, null, 'member tries');
    r := r || 'FAIL member proposed; ';
  exception when insufficient_privilege then r := r || 'ok members cannot propose gifts; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', a2, 'role', 'authenticated')::text, true);
  perform public.admin_decide_gift(v1, true, 'Checked price and commission');
  reset role;
  begin
    update public.gift_catalog_versions set token_price = 1 where id = v1;
    r := r || 'FAIL approved price edited; ';
  exception when insufficient_privilege then r := r || 'ok an approved gift price never changes; ';
  end;
  set local role authenticated;

  -- ===== Sending =====
  -- A mutual like makes a match.
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.likes (liker_id, liked_id) values (mb, cm);
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.likes (liker_id, liked_id) values (cm, mb);
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select id into m from public.matches where user_a = least(mb, cm) and user_b = greatest(mb, cm);
  begin
    perform public.send_gift('rose', cm, 'booking', b1, 'gift-req-0001');
    r := r || 'FAIL gift while off; ';
  exception when raise_exception then r := r || 'ok gifts are refused while the gift sandbox is off; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_set_gift_sandbox(true, 20, 2);
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select balance into bal0 from public.token_wallets where user_id = mb;
  g1 := public.send_gift('rose', cm, 'booking', b1, 'gift-req-0001');
  g2 := public.send_gift('rose', cm, 'booking', b1, 'gift-req-0001');  -- retry of the same request
  select balance into bal from public.token_wallets where user_id = mb;
  r := r || case when g1 = g2 and bal = bal0 - 100 then 'ok a gift is charged once even when the request is retried; '
                 else 'FAIL charge ' || (bal0 - bal) || '; ' end;
  select * into e from public.gift_sends where id = g1;
  r := r || case when e.token_price = 100 and e.commission_tokens = 20 and e.creator_tokens = 80 and e.version_id = v1
                 then 'ok the gift keeps a snapshot of price and split (80 to the companion, 20 commission); '
                 else 'FAIL snapshot; ' end;
  g3 := public.send_gift('rose', cm, 'match', m, 'gift-req-0001x');  -- second gift, from the match chat
  begin
    perform public.send_gift('rose', cm, 'booking', b1, 'gift-req-0002');
    r := r || 'FAIL pair cap; ';
  exception when raise_exception then r := r || 'ok the daily limit per companion applies; ';
  end;
  begin
    perform public.send_gift('rose', mb, 'booking', b1, 'gift-req-0003');
    r := r || 'FAIL self gift; ';
  exception when raise_exception then r := r || 'ok members cannot gift themselves or non-companions; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  begin
    perform public.send_gift('rose', cm, 'booking', b1, 'gift-req-0004');
    r := r || 'FAIL stranger used someone else''s booking; ';
  exception when raise_exception then r := r || 'ok a gift needs a shared booking, call or match; ';
  end;
  reset role;
  insert into public.blocks (blocker_id, blocked_id) values (cm, mb);
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.send_gift('rose', cm, 'booking', b1, 'gift-req-0005');
    r := r || 'FAIL gift after block; ';
  exception when raise_exception then r := r || 'ok no gifts once either person blocks the other; ';
  end;
  reset role;
  delete from public.blocks where blocker_id = cm and blocked_id = mb;
  update public.gift_settings set daily_pair_cap = 5;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    -- Not more than the wallet holds.
    reset role;
    update public.token_wallets set balance = 50 where user_id = mb;
    set local role authenticated;
    perform public.send_gift('rose', cm, 'booking', b1, 'gift-req-0007');
    r := r || 'FAIL overspent; ';
  exception when raise_exception then r := r || 'ok a gift cannot cost more than the wallet holds; ';
  end;

  -- ===== Earnings are not tokens =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  select * into e from public.my_earnings_summary();
  r := r || case when e.gift_tokens = 160 and e.booking_tokens = eb1 and e.available = eb1 + 160 and e.reserved = 0
                 then 'ok the companion sees booking and gift earnings separately; ' else 'FAIL summary; ' end;
  select coalesce(balance, 0) into n from public.token_wallets where user_id = cm;
  r := r || case when n = 100 then 'ok gift earnings never reach the companion''s spendable wallet (bonus only); '
                 else 'FAIL companion wallet ' || n || '; ' end;
  begin
    insert into public.creator_earnings_ledger (creator_id, available_delta, available_after, reserved_after, paid_after,
                                                reason, ref_type, ref_id, idempotency_key)
    values (cm, 1000, 1000, 0, 0, 'gift_earning', 'gift', 'x', 'self-credit-0001');
    r := r || 'FAIL companion wrote own earnings; ';
  exception when insufficient_privilege then r := r || 'ok companions cannot write their earnings; ';
  end;
  begin
    perform private.earnings_post(cm, 1000, 0, 0, 'gift_earning', 'gift', 'x', 'self-credit-0002');
    r := r || 'FAIL earnings_post callable; ';
  exception when insufficient_privilege then r := r || 'ok the earnings writer is not callable by members; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  select count(*) into n from public.creator_earnings_ledger;
  r := r || case when n = 0 then 'ok members cannot read others'' earnings; ' else 'FAIL earnings visible ' || n || '; ' end;
  select count(*) into n from public.gift_sends;
  r := r || case when n = 0 then 'ok members cannot see other people''s gifts; ' else 'FAIL gifts visible; ' end;

  -- ===== Reversal and reconciliation =====
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_reverse_gift(g1, 'Member asked for a refund');
    r := r || 'FAIL member reversed; ';
  exception when insufficient_privilege then r := r || 'ok only admins reverse gifts; ';
  end;
  select balance into bal0 from public.token_wallets where user_id = mb;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  perform public.admin_reverse_gift(g1, 'Sent by mistake, refunded');
  begin
    perform public.admin_reverse_gift(g1, 'Again');
    r := r || 'FAIL double reversal; ';
  exception when raise_exception then r := r || 'ok a gift is reversed at most once; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select balance into bal from public.token_wallets where user_id = mb;
  perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
  r := r || case when bal = bal0 + 100 then 'ok the sender gets the whole gift price back; ' else 'FAIL refund; ' end;
  select bool_and(x.ok) into ok from public.admin_ledger_reconciliation() x;
  select count(*) into n from public.admin_ledger_reconciliation() x where x.check_name like '%total' or x.check_name = 'gift_wallet_net';
  r := r || case when ok and n = 4 then 'ok every ledger reconciles after settlement, reversal, gifts and a refund; '
                 else 'FAIL reconciliation; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_ledger_reconciliation();
    r := r || 'FAIL member reconciliation; ';
  exception when insufficient_privilege then r := r || 'ok reconciliation is for staff only; ';
  end;
  reset role;
  select count(*) into n from public.notifications where user_id = cm and kind = 'gift_received'
    and title = 'You received a gift' and body = 'Open RentMate to see it.';
  r := r || case when n = 2 then 'ok gift notifications are generic (no name, amount or gift); ' else 'FAIL notifications ' || n || '; ' end;
  begin
    update public.gift_sends set token_price = 1 where id = g1;
    r := r || 'FAIL gift edited; ';
  exception when others then r := r || 'ok sent gifts are append-only; ';
  end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
