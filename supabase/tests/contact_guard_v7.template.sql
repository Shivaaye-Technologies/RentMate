-- Contact-detail guard version 7 (migration 20261204090000): the in-app exemption must end the sentence. Always
-- rolls back. Every result must start with "ok".
-- GENERATED from supabase/tests/contact_guard_v7.template.sql by scripts/gen-contact-guard-v4-test.mjs: the examples are
-- CONTACT_EXAMPLES through CONTACT_EXAMPLES_V7 in apps/web/src/contactGuard.ts (the web test checks every one is here).
do $$
declare
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  adm uuid := gen_random_uuid();
  svc uuid; b1 uuid; b2 uuid; b3 uuid; b4 uuid; b5 uuid;
  r text := ''; bad text := ''; e record; dt text; n bigint; msg text; ok_sent int := 0; refused int := 0;
begin
  for e in select * from (values
--EXAMPLES--
  ) as x(t, k) loop
    if private.contact_info(e.t) is distinct from e.k then
      bad := bad || format('[%s => %s, expected %s] ', e.t, coalesce(private.contact_info(e.t), 'null'), coalesce(e.k, 'null'));
    end if;
  end loop;
  r := r || case when bad = '' then 'ok all --COUNT-- shared examples agree with the app rules; ' else 'FAIL ' || bad || '; ' end;

  -- ===== chr(30) separates messages only inside the split check; a member's own chr(30) is a space =====
  r := r || case when private.contact_info('direct payment through the app?' || chr(30) || 'nope') = 'phrase'
                  and private.contact_info_joined('direct payment through the app?' || chr(30) || 'see you at 5') is null
                  -- Version 8 joins one turn with chr(31) and separates turns with chr(30); version 7 used chr(30).
                  and private.contact_info_joined('direct payment through the app'
                        || case when to_regprocedure('private.contact_rules(text, boolean)') is null then chr(30) else chr(31) end
                        || 'sucks') = 'phrase'
             then 'ok message boundaries cannot be forged and an unfinished sentence continues into the next message; '
             else 'FAIL message boundary handling; ' end;
  r := r || case when has_function_privilege('authenticated', 'private.contact_info_joined(text, boolean)', 'execute')
                   -- private.contact_exempt_in_app exists only in version 7 (version 8 drops it).
                   or (to_regprocedure('private.contact_exempt_in_app(text)') is not null
                       and has_function_privilege('anon', 'private.contact_exempt_in_app(text)', 'execute'))
             then 'FAIL the v7 helper functions are executable by API roles; '
             else 'ok the v7 helper functions are not executable by API roles; ' end;

  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@contact7.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[cm, mb, adm]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max, is_tester)
  select u, 'Member', 30, 'friendship', 18, 60, true from unnest(array[cm, mb, adm]) u;
  insert into private.user_roles (user_id, role) values (adm, 'admin');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Friendly city guide', 'Delhi', 'Saket');
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'checked');
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(mb, 2000, 'contact7-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  -- One scenario per conversation: in this one test transaction every message shares now(), so the order in which the
  -- split check joins earlier messages is arbitrary.
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact7-b1-00001');
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact7-b2-00001');
  b3 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact7-b3-00001');
  b4 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '6 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact7-b4-00001');
  b5 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '7 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact7-b5-00001');

  -- ===== The third review's 20 negative remarks are refused through the real chat triggers =====
  foreach msg in array array[
    'pay me directly through the app is not happening',
    'pay me directly through the app is overrated',
    'direct payment through the app sucks',
    'direct deal in the app is a ripoff',
    'pay you directly in the app is a waste of money',
    'direct payment via the app is pointless',
    'direct payment through the app? nope',
    'direct deal on the app?? haha no',
    'pay me directly on the app, never',
    'pay you direct on the platform? nah',
    'direct booking through the app is overpriced',
    'direct payment in the app... jk',
    U&'pay me directly through the app \+01F644',
    'direct payment through the app is too costly',
    'direct payment through the app is way too expensive',
    'direct payment through the app is super expensive',
    'direct payment through the app is very bad',
    'direct payment through the app is not safe',
    'pay me directly inside the app? lmao',
    'direct contact through the app is boring'] loop
    begin
      insert into public.booking_messages (booking_id, body) values (b1, msg);
      r := r || format('FAIL sent: %s; ', msg);
    exception when check_violation then
      get stacked diagnostics dt = pg_exception_detail;
      if dt = 'contact:phrase' then refused := refused + 1; else r := r || format('FAIL detail %s for %s; ', dt, msg); end if;
    end;
  end loop;
  r := r || case when refused = 20 then 'ok the 20 negative remarks are refused by the trigger; ' else format('FAIL only %s of 20 refused; ', refused) end;

  -- ===== Legitimate in-app payment discussion sends, one message after another in one conversation =====
  foreach msg in array array[
    'Is direct payment through the app safe?',
    'Can I do a direct booking through the app?',
    'Will you accept direct payment of the tip in the app?',
    'Can I pay you directly in the app tomorrow?',
    'Is direct booking via the app possible?',
    'direct payment through the app is safe.',
    'Direct booking in the app, thanks!',
    'Can I make a direct booking on RentMate?',
    'Is direct payment inside the app allowed?'] loop
    begin
      insert into public.booking_messages (booking_id, body) values (b2, msg);
      ok_sent := ok_sent + 1;
    exception when check_violation then r := r || format('FAIL refused: %s; ', msg);
    end;
  end loop;
  r := r || case when ok_sent = 9 then 'ok 9 legitimate in-app payment messages send consecutively; ' else '' end;

  -- ===== Split continuations: an unfinished in-app sentence continues into the next message =====
  insert into public.booking_messages (booking_id, body) values (b3, 'direct payment through the app');
  begin
    insert into public.booking_messages (booking_id, body) values (b3, 'is way too expensive');
    r := r || 'FAIL a split negative remark was sent; ';
  exception when check_violation then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'contact:phrase' then 'ok "direct payment through the app" then "is way too expensive" is refused; ' else 'FAIL detail ' || dt || '; ' end;
  end;
  begin
    insert into public.booking_messages (booking_id, body) values (b3, 'nope');
    r := r || 'FAIL a split rejection was sent; ';
  exception when check_violation then r := r || 'ok "nope" after it is refused too; ';
  end;
  insert into public.booking_messages (booking_id, body) values (b4, 'Is direct payment through the app safe?');
  -- A courtesy follow-up: version 8 (20261204120000) accepts only courtesy or another in-app sentence here until
  -- someone replies; version 7 accepted any next message after a finished sentence.
  insert into public.booking_messages (booking_id, body) values (b4, 'Thanks, see you at 5');
  r := r || 'ok a finished in-app question does not block a courtesy follow-up; ';

  -- ===== Earlier protections are unchanged: contact splits, negation, and the lock =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b5, '98765');
  begin
    insert into public.booking_messages (booking_id, body) values (b5, '43210');
    r := r || 'FAIL a split phone number was sent; ';
  exception when check_violation then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'contact:phone' then 'ok a phone number split across messages is refused; ' else 'FAIL detail ' || dt || '; ' end;
  end;
  begin
    insert into public.booking_messages (booking_id, body) values (b5, 'pay me directly, not through the app');
    r := r || 'FAIL a negated in-app payment was sent; ';
  exception when check_violation then r := r || 'ok "not through the app" cancels the in-app exemption; ';
  end;
  r := r || case when (select prosrc from pg_proc where oid = 'private.reject_split_contact()'::regprocedure) like '%pg_advisory_xact_lock%'
             then 'ok the split check still takes the per-sender, per-conversation lock; ' else 'FAIL the split check lost its lock; ' end;

  -- ===== Nothing refused was stored =====
  reset role;
  select count(*) into n from public.booking_messages where booking_id in (b1, b2, b3, b4, b5) and kind = 'text';
  r := r || case when n = 9 + 4 then 'ok refused messages left no rows; ' else 'FAIL text rows ' || n || '; ' end;
  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
