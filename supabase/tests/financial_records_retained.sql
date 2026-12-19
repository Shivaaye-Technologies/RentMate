-- Financial records survive account deletion (migration 20261218090000_financial_records_survive_deletion.sql).
-- Always rolls back. Every result must start with "ok".
do $$
declare
  m uuid := gen_random_uuid();   -- member with purchases, spends and a refund
  c uuid := gen_random_uuid();   -- companion
  x uuid := gen_random_uuid();   -- member with nothing in flight
  y uuid := gen_random_uuid();   -- member for the other in-flight states
  z uuid := gen_random_uuid();   -- member with a web order snapshot
  adm uuid := gen_random_uuid(); -- admin
  cfg uuid; bk2 uuid := gen_random_uuid(); po uuid; cs uuid;
  bk uuid := gen_random_uuid();  -- booking id of the hold fixture
  r text := ''; n bigint; bal bigint; sum_delta bigint; last_after bigint; e1 bigint; e2 bigint;
  blockers text[]; probe text; bad text; fin text[]; t text; rl text;
begin
  insert into auth.users (id, email, aud, role)
  select u, u::text || '@books.test', 'authenticated', 'authenticated' from unnest(array[m, c, x, y, z, adm]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[m, c, x, y, z, adm]) u;
  insert into private.user_roles (user_id, role) values (adm, 'admin');
  -- History: the 100-token bonus (automatic), a purchase credit, a spend and a refund.
  perform private.ledger_post(m, 500, 'admin_adjustment', 'payment_order', 'po-1', 'books:purchase:0001');
  perform private.ledger_post(m, -30, 'message', 'message', 'msg-1', 'books:spend:0001');
  perform private.ledger_post(m, 30, 'refund', 'message', 'msg-1', 'books:refund:0001');

  -- ===== Schema =====
  r := r || case when not exists (select 1 from pg_constraint
                                  where conname in ('token_wallets_user_id_fkey', 'token_ledger_user_id_fkey',
                                                    'financial_transaction_snapshots_user_id_fkey'))
                 then 'ok the wallet, ledger and transaction snapshots no longer depend on the account row; '
                 else 'FAIL cascading keys still present; ' end;
  r := r || case when not has_table_privilege('authenticated', 'private.closed_accounts', 'select')
                  and not has_table_privilege('anon', 'private.closed_accounts', 'select')
                  and (select relrowsecurity from pg_class where oid = 'private.closed_accounts'::regclass)
                 then 'ok closure records are not readable by clients; ' else 'FAIL closure records readable; ' end;
  r := r || case when has_function_privilege('authenticated', 'public.my_account_deletion_blockers()', 'execute')
                  and not has_function_privilege('anon', 'public.my_account_deletion_blockers()', 'execute')
                  and not has_function_privilege('authenticated', 'private.account_deletion_blockers(uuid)', 'execute')
                 then 'ok only signed-in members can ask what blocks their own deletion; '
                 else 'FAIL deletion-check privileges; ' end;

  -- ===== The ledger is strictly append-only, even for the owner =====
  bad := '';
  foreach probe in array array['update public.token_ledger set delta = delta where user_id = ''' || m || '''',
                               'delete from public.token_ledger where user_id = ''' || m || '''',
                               'truncate public.token_ledger'] loop
    begin
      execute probe;
      bad := bad || probe || ' | ';
    exception when insufficient_privilege then null;
    end;
  end loop;
  r := r || case when bad = '' then 'ok no update, delete or truncate reaches the ledger, even as owner; '
                 else 'FAIL ledger writable: ' || bad || '; ' end;

  -- ===== Deletion is refused while money is in flight =====
  -- Fixtures: a hold and an open withdrawal. The hold table's triggers (its foreign key to bookings and its lifecycle
  -- guards, which other suites test) stay paused while the fixture moves held -> frozen -> released; the withdrawal
  -- table's only for its insert. Superuser, inside this rolled-back test; both are re-enabled before the deletion
  -- that succeeds.
  alter table public.booking_token_holds disable trigger all;
  alter table public.withdrawal_requests disable trigger all;
  insert into public.booking_token_holds (booking_id, member_id, companion_id, tokens, status)
  values (bk, m, c, 200, 'held');
  insert into public.withdrawal_requests (creator_id, tokens, paise_per_token, amount_paise, beneficiary_ref, status,
                                          idempotency_key)
  values (c, 1000, 100, 100000, 'sandbox-beneficiary-1', 'requested', 'books:withdrawal:0001');
  alter table public.withdrawal_requests enable trigger all;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', m, 'role', 'authenticated')::text, true);
  blockers := public.my_account_deletion_blockers();
  r := r || case when blockers = array['booking_tokens_held']
                 then 'ok a member sees that held booking tokens block deletion; '
                 else 'FAIL member blockers ' || coalesce(array_to_string(blockers, ','), 'null') || '; ' end;
  begin
    perform public.delete_my_account();
    r := r || 'FAIL member deleted with tokens held; ';
  exception when sqlstate '55006' then r := r || 'ok a member cannot delete the account while booking tokens are held; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  blockers := public.my_account_deletion_blockers();
  r := r || case when blockers = array['companion_booking_open', 'withdrawal_open']
                 then 'ok a companion sees the open booking and the open withdrawal; '
                 else 'FAIL companion blockers ' || coalesce(array_to_string(blockers, ','), 'null') || '; ' end;
  begin
    perform public.delete_my_account();
    r := r || 'FAIL companion deleted with money in flight; ';
  exception when sqlstate '55006' then r := r || 'ok a companion cannot delete the account with money in flight; ';
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  -- Other routes (an admin, the dashboard) go through the same rule.
  begin
    delete from auth.users where id = m; -- policy-guard: allow (account deletion path)
    r := r || 'FAIL owner deleted a member with tokens held; ';
  exception when sqlstate '55006' then r := r || 'ok no deletion route skips the in-flight check; ';
  end;
  -- A frozen hold blocks too.
  update public.booking_token_holds set status = 'frozen', freeze_reason = 'dispute' where booking_id = bk;
  r := r || case when private.account_deletion_blockers(m) = array['booking_tokens_held']
                 then 'ok a frozen hold still blocks deletion; ' else 'FAIL frozen hold; ' end;

  -- ===== Once nothing is in flight, deletion removes the person and keeps the books =====
  update public.booking_token_holds set status = 'released' where booking_id = bk;
  alter table public.booking_token_holds enable trigger all;
  select balance into bal from public.token_wallets where user_id = m;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', m, 'role', 'authenticated')::text, true);
  perform public.delete_my_account();
  reset role;
  perform set_config('request.jwt.claims', '', true);
  r := r || case when not exists (select 1 from public.profiles where id = m)
                  and not exists (select 1 from auth.users where id = m)
                 then 'ok the profile and sign-in are deleted; ' else 'FAIL person not deleted; ' end;
  select count(*), sum(delta) into n, sum_delta from public.token_ledger where user_id = m;
  select balance_after into last_after from public.token_ledger where user_id = m order by id desc limit 1;
  r := r || case when n = 4 and sum_delta = bal and last_after = bal
                       and (select balance from public.token_wallets where user_id = m) = bal
                 then 'ok all four ledger entries and the wallet survive and still reconcile; '
                 else 'FAIL ledger after deletion n=' || n || '; ' end;
  r := r || case when exists (select 1 from public.token_ledger where user_id = m and idempotency_key = 'books:purchase:0001')
                  and exists (select 1 from public.token_ledger where user_id = m and reason = 'refund')
                 then 'ok the purchase and the refund are still on record; ' else 'FAIL history lost; ' end;
  r := r || case when (select wallet_balance = bal and earnings_available = 0 and earnings_reserved = 0
                              and last_ledger_entry = (select max(id) from public.token_ledger where user_id = m)
                       from private.closed_accounts where user_id = m)
                 then 'ok a closure record keeps the balance at deletion and the last ledger entry; '
                 else 'FAIL closure record; ' end;
  r := r || case when exists (select 1 from public.booking_token_holds where booking_id = bk and member_id = m)
                 then 'ok the booking hold record is kept; ' else 'FAIL hold record lost; ' end;

  -- ===== Late money for a deleted account posts once and reconciles =====
  e1 := private.ledger_post(m, 200, 'refund', 'booking', bk::text, 'books:late-refund:0001');
  e2 := private.ledger_post(m, 200, 'refund', 'booking', bk::text, 'books:late-refund:0001');
  select count(*), sum(delta) into n, sum_delta from public.token_ledger where user_id = m;
  r := r || case when e1 = e2 and n = 5 and sum_delta = bal + 200
                       and (select balance from public.token_wallets where user_id = m) = bal + 200
                 then 'ok a late refund to a deleted account posts once and the books still balance; '
                 else 'FAIL late refund n=' || n || '; ' end;
  r := r || case when (select wallet_balance from private.closed_accounts where user_id = m) = bal
                 then 'ok the closure record keeps the balance as it was at deletion; ' else 'FAIL closure record moved; ' end;
  r := r || case when (select post_closure_entries = 1 and post_closure_token_delta = 200 and last_post_closure_at is not null
                       from private.closed_accounts where user_id = m)
                 then 'ok the late refund is counted on the closure record for settlement; ' else 'FAIL post-closure count; ' end;
  -- A notification for a deleted account is skipped instead of failing the late payment or refund.
  perform private.notify(m, 'booking_cancelled', 'Late', 'late', null);
  r := r || case when not exists (select 1 from public.notifications where user_id = m)
                 then 'ok a notification to a deleted account is skipped without an error; ' else 'FAIL notify; ' end;
  -- Admins (only) can see closed accounts with postings after closure.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  select count(*) into n from public.admin_closed_accounts() where user_id = m and post_closure_entries = 1
                                                               and wallet_balance_now = bal + 200;
  r := r || case when n = 1 then 'ok admins see the closed account, its balance now and the late posting; ' else 'FAIL admin view; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  begin
    perform * from public.admin_closed_accounts();
    r := r || 'FAIL member read closed accounts; ';
  exception when insufficient_privilege then r := r || 'ok members cannot read closed accounts; ';
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);

  -- ===== Other money in flight blocks deletion too (each state on its own, then cleared) =====
  -- A web payment in progress: pending, under review, or just created; an old abandoned order does not block.
  select id into cfg from public.financial_config_versions limit 1;
  alter table public.payment_orders disable trigger all;
  insert into public.payment_orders (user_id, package_code, tokens, currency, subtotal_paise, tax_paise, total_paise,
                                     pricing_config_id, tax_config_id, status, idempotency_key)
  values (y, 'p100', 100, 'INR', 1000, 180, 1180, coalesce(cfg, gen_random_uuid()), coalesce(cfg, gen_random_uuid()),
          'pending', 'books:order:0001') returning id into po;
  r := r || case when private.account_deletion_blockers(y) = array['payment_in_progress']
                 then 'ok a pending web payment blocks deletion; ' else 'FAIL pending order; ' end;
  update public.payment_orders set status = 'created', created_at = now() - interval '2 hours' where id = po;
  r := r || case when cardinality(private.account_deletion_blockers(y)) = 0
                 then 'ok an order abandoned hours ago does not block deletion; ' else 'FAIL old order blocks; ' end;
  update public.payment_orders set created_at = now() where id = po;
  r := r || case when private.account_deletion_blockers(y) = array['payment_in_progress']
                 then 'ok an order created in the last hour blocks deletion; ' else 'FAIL fresh order; ' end;
  update public.payment_orders set status = 'paid', payment_id = 'pay_books_0001' where id = po;
  alter table public.payment_orders enable trigger all;
  -- A disputed booking (even when its hold is already settled).
  alter table public.bookings disable trigger all;
  insert into public.bookings (id, reference, member_id, companion_id, category, service_title, pricing, starts_at, ends_at,
                               timezone, price_inr, commission_pct, meeting_point, cancellation_policy, status)
  values (bk2, 'RM-BOOKS-0002', y, c, 'coffee', 'Coffee', 'session', now() - interval '2 days', now() - interval '2 days' + interval '1 hour',
          'Asia/Kolkata', 900, 20, 'Cafe on FC Road', 'flexible', 'disputed');
  r := r || case when private.account_deletion_blockers(y) = array['booking_disputed']
                 then 'ok a disputed booking blocks deletion; ' else 'FAIL disputed booking ' || array_to_string(private.account_deletion_blockers(y), ',') || '; ' end;
  update public.bookings set status = 'completed' where id = bk2;
  alter table public.bookings enable trigger all;
  -- An answered call from the last day still waiting to be billed; a call that was never answered does not block.
  insert into public.call_sessions (caller_id, callee_id, mode, status, answered_at, ended_at)
  values (y, x, 'voice', 'missed', null, now()) returning id into cs;
  r := r || case when cardinality(private.account_deletion_blockers(y)) = 0
                 then 'ok an unanswered call does not block deletion; ' else 'FAIL missed call blocks; ' end;
  update public.call_sessions set status = 'ended', answered_at = now() - interval '5 minutes' where id = cs;
  r := r || case when private.account_deletion_blockers(y) = array['call_billing_pending']
                 then 'ok an answered call not yet billed blocks deletion; ' else 'FAIL unbilled call; ' end;
  update public.call_sessions set billing_status = 'free' where id = cs;
  r := r || case when cardinality(private.account_deletion_blockers(y)) = 0
                 then 'ok once billed, nothing blocks; ' else 'FAIL still blocked; ' end;

  -- ===== An account with a web order snapshot can be deleted, and the snapshot is kept =====
  insert into public.financial_transaction_snapshots (user_id, source_type, source_reference, currency, token_quantity,
                                                      subtotal_paise, tax_paise, total_paise, pricing_snapshot, tax_snapshot,
                                                      idempotency_key)
  values (z, 'token_purchase', 'order-z-1', 'INR', 100, 1000, 180, 1180, '{}', '{}', 'books:snapshot:0001');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', z, 'role', 'authenticated')::text, true);
  perform public.delete_my_account();
  reset role;
  perform set_config('request.jwt.claims', '', true);
  r := r || case when not exists (select 1 from public.profiles where id = z)
                  and exists (select 1 from public.financial_transaction_snapshots where user_id = z and source_reference = 'order-z-1')
                 then 'ok an account with a web order snapshot deletes and the snapshot keeps its account id; '
                 else 'FAIL snapshot deletion; ' end;

  -- ===== An account with nothing in flight is unaffected =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  blockers := public.my_account_deletion_blockers();
  perform public.delete_my_account();
  reset role;
  perform set_config('request.jwt.claims', '', true);
  r := r || case when cardinality(blockers) = 0 and not exists (select 1 from public.profiles where id = x)
                  and exists (select 1 from public.token_ledger where user_id = x and reason = 'registration_bonus')
                 then 'ok a member with nothing in flight deletes at once, the bonus entry stays on record; '
                 else 'FAIL plain deletion; ' end;
  -- Anonymous callers get nothing.
  set local role anon;
  begin
    perform public.my_account_deletion_blockers();
    r := r || 'FAIL anon asked for blockers; ';
  exception when insufficient_privilege then r := r || 'ok anonymous visitors cannot call the deletion check; ';
  end;
  reset role;

  -- ===== M3: no TRUNCATE on any financial record, by any role =====
  fin := array[
    'public.booking_settlement_reversals', 'public.booking_token_hold_events', 'public.booking_token_holds',
    'public.creator_booking_earnings', 'public.creator_earnings_accounts', 'public.creator_earnings_ledger',
    'public.financial_transaction_snapshots', 'public.gift_reversals', 'public.gift_sends', 'public.payment_orders',
    'public.payment_resolutions', 'public.platform_commission_entries', 'public.platform_revenue_ledger',
    'public.store_purchase_events', 'public.store_purchases', 'public.token_ledger', 'public.token_wallets',
    'public.transactions', 'public.withdrawal_events', 'public.withdrawal_requests',
    'public.booking_token_quotes', 'public.call_sessions', 'public.financial_config_approvals',
    'public.financial_config_versions',
    'private.closed_accounts', 'private.payment_webhook_events', 'private.payout_webhook_events'];
  -- Nobody but the owner holds the privilege any more; the API roles keep everything else they had.
  bad := '';
  foreach t in array fin loop
    if has_table_privilege('service_role', t, 'TRUNCATE') or has_table_privilege('anon', t, 'TRUNCATE')
       or has_table_privilege('authenticated', t, 'TRUNCATE') then bad := bad || t || ' | '; end if;
  end loop;
  r := r || case when bad = '' then 'ok no API role holds TRUNCATE on any of the 27 financial tables; '
                 else 'FAIL truncate still granted: ' || bad || '; ' end;
  bad := '';
  foreach t in array fin loop
    -- service_role held REFERENCES, TRIGGER and TRUNCATE here (Supabase defaults; the API works through definer
    -- functions): exactly TRUNCATE is gone.
    if t like 'public.%' and not (has_table_privilege('service_role', t, 'REFERENCES')
                                  and has_table_privilege('service_role', t, 'TRIGGER')) then bad := bad || t || ' | '; end if;
  end loop;
  r := r || case when bad = '' and (select count(*) from private.revoked_truncate_grants where grantee = 'service_role') = 24
                 then 'ok only TRUNCATE was taken from service_role (24 public tables recorded), its other rights stay; '
                 else 'FAIL grants changed: ' || bad || '; ' end;
  -- service_role, anon and authenticated: refused (the privilege is gone).
  bad := '';
  foreach rl in array array['service_role', 'anon', 'authenticated'] loop
    foreach t in array fin loop
      execute format('set local role %I', rl);
      begin
        execute format('truncate %s', t);
        bad := bad || rl || ':' || t || ' | ';
      exception
        when insufficient_privilege then null;
        -- Any other error (a foreign key refusing a plain TRUNCATE) means the privilege check let it through.
        when others then bad := bad || rl || ':' || t || ' (privilege held) | ';
      end;
      reset role;
    end loop;
  end loop;
  r := r || case when bad = '' then 'ok service_role, anon and authenticated cannot truncate any financial table; '
                 else 'FAIL truncated: ' || bad || '; ' end;
  -- The guard holds on its own: as the owner (every privilege), and as service_role even with TRUNCATE granted back.
  -- CASCADE, so a foreign key cannot refuse the statement before the guard runs.
  bad := '';
  foreach t in array fin loop
    begin
      execute format('truncate %s cascade', t);
      bad := bad || 'owner:' || t || ' | ';
    exception when insufficient_privilege then
      if sqlerrm not like 'Financial records are permanent%' and sqlerrm <> 'The token ledger is append-only.' then
        bad := bad || 'owner:' || t || ' (' || sqlerrm || ') | ';
      end if;
    end;
  end loop;
  foreach t in array fin loop
    if t like 'public.%' then execute format('grant truncate on %s to service_role', t); end if;
  end loop;
  foreach t in array fin loop
    if t like 'public.%' then
      set local role service_role;
      begin
        execute format('truncate %s cascade', t);
        bad := bad || 'regranted:' || t || ' | ';
      exception when insufficient_privilege then
        if sqlerrm not like 'Financial records are permanent%' and sqlerrm <> 'The token ledger is append-only.' then
          bad := bad || 'regranted:' || t || ' (' || sqlerrm || ') | ';
        end if;
      end;
      reset role;
    end if;
  end loop;
  foreach t in array fin loop
    if t like 'public.%' then execute format('revoke truncate on %s from service_role', t); end if;
  end loop;
  r := r || case when bad = '' then 'ok the guard stops TRUNCATE on all 27 even for the owner, and for service_role with the privilege granted back; '
                 else 'FAIL guard bypassed: ' || bad || '; ' end;
  -- A cascading TRUNCATE from bookings or profiles cannot reach them either.
  bad := '';
  foreach probe in array array['truncate public.bookings cascade', 'truncate public.profiles cascade'] loop
    begin
      execute probe;
      bad := bad || probe || ' | ';
    exception
      when insufficient_privilege then null;
      when others then bad := bad || probe || ' (' || sqlerrm || ') | ';
    end;
  end loop;
  r := r || case when bad = '' and exists (select 1 from public.token_ledger where user_id = m)
                  and exists (select 1 from public.profiles)
                 then 'ok TRUNCATE ... CASCADE from bookings or profiles is stopped and nothing is removed; '
                 else 'FAIL cascade truncate: ' || bad || '; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
