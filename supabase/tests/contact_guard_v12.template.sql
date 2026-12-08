-- Contact-detail guard version 12 (migration 20261207190000): off-platform bank requests and cash payment refused, a
-- refund to one's own account allowed, price lists (including prices ending in 99) never read as a number, five
-- two-digit groups, distant halves, single digits and doubled or run-together spoken digits read. Always rolls back.
-- Every result must start with "ok".
-- GENERATED from supabase/tests/contact_guard_v12.template.sql by scripts/gen-contact-guard-v4-test.mjs: the examples are
-- CONTACT_EXAMPLES through CONTACT_EXAMPLES_V12 in apps/web/src/contactGuard.ts (the web test checks every one is here);
-- CONTACT_EXAMPLES_V12 alone is also sent through the real chat trigger, one message at a time.
-- Also run on a real PostgreSQL server by scripts/test-db-postgres.sh.
do $$
declare
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  adm uuid := gen_random_uuid();
  svc uuid; b1 uuid; b2 uuid; b3 uuid; b4 uuid; b5 uuid; b6 uuid; b7 uuid; b8 uuid; b9 uuid; b10 uuid;
  pair text[]; i int;
  r text := ''; bad text := ''; e record; dt text; n bigint; msg text; m1 uuid; m2 uuid;
  t1 timestamptz; t2 timestamptz; t3 timestamptz;
  fneg text := ''; fpos text := ''; nref int := 0; nok int := 0;
begin
  for e in select * from (values
--EXAMPLES--
  ) as x(t, k) loop
    if private.contact_info(e.t) is distinct from e.k then
      bad := bad || format('[%s => %s, expected %s] ', e.t, coalesce(private.contact_info(e.t), 'null'), coalesce(e.k, 'null'));
    end if;
  end loop;
  r := r || case when bad = '' then 'ok all --COUNT-- shared examples agree with the app rules; ' else 'FAIL ' || bad || '; ' end;

  r := r || case when has_function_privilege('authenticated', 'private.contact_normalise(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_normalise(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_has_phone(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_rules(text, boolean)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_info_joined(text, boolean)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_phone_in(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_phone_in(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_exempt_unit(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_window_phone(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_window_phone(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_split_tail(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_split_tail(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_mask_price_runs(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_mask_price_runs(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_decode_spoken(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_decode_spoken(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_split_spoken(text, boolean)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_has_phone_reading(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_has_phone_reading(text)', 'execute')
             then 'FAIL a contact helper is executable by an API role; '
             else 'ok the v12 helpers are not executable by API roles; ' end;
  r := r || case when (select bool_and(not p.prosecdef and p.proconfig @> array['search_path=""'])
                         from pg_proc p where p.oid in ('private.contact_mask_price_runs(text)'::regprocedure,
                                                         'private.contact_decode_spoken(text)'::regprocedure,
                                                         'private.contact_split_spoken(text, boolean)'::regprocedure,
                                                         'private.contact_has_phone_reading(text)'::regprocedure))
             then 'ok the v12 helpers are invoker functions with an empty search_path; '
             else 'FAIL v12 helper security settings; ' end;
  r := r || case when private.contact_mask_price_runs('options 699, 799, 999 and 1299') = 'options 699amt, 799amt, 999amt and 1299amt'
                  and private.contact_mask_price_runs('98765 43210') = '98765 43210'
                  and private.contact_decode_spoken('nineeight ninee one') = '9 8 9 one'
             then 'ok price lists are marked and run-together spoken digits are decoded, ordinary text kept; '
             else 'FAIL v12 helpers: ' || private.contact_mask_price_runs('options 699, 799, 999 and 1299') || ' / '
                  || private.contact_decode_spoken('nineeight ninee one') || '; ' end;
  -- Version 11's helpers are not security definer and pin an empty search_path.
  r := r || case when (select bool_and(not p.prosecdef and p.proconfig @> array['search_path=""'])
                         from pg_proc p where p.oid in ('private.contact_window_phone(text)'::regprocedure,
                                                         'private.contact_split_tail(text)'::regprocedure))
             then 'ok the v11 helpers are invoker functions with an empty search_path; '
             else 'FAIL v11 helper security settings; ' end;
  -- Look-alikes: strokes, hooks, insular and Armenian letters read as ASCII; Hindi, Arabic and Hebrew text is kept.
  r := r || case when private.contact_normalise(U&'\0111\0257\0167\A77A\056A\024F') = 'ddtddy'
                  and private.contact_normalise(U&'\0915\093F\0924\093E\092C \0645\0631\062D\0628\0627 \05E9\05DC\05D5\05DD')
                      = U&'\0915\093F\0924\093E\092C \0645\0631\062D\0628\0627 \05E9\05DC\05D5\05DD'
             then 'ok look-alikes read as ASCII and Hindi, Arabic and Hebrew text is kept; '
             else 'FAIL v11 look-alikes: ' || private.contact_normalise(U&'\0111\0257\0167\A77A\056A\024F') || '; ' end;
  -- The split tail: whole up to 200 characters, otherwise the last 200 from the first word that starts inside them.
  r := r || case when private.contact_split_tail('short') = 'short'
                  and private.contact_split_tail(repeat('a', 300) || ' tail 98765') = 'tail 98765'
                  and length(private.contact_split_tail(repeat('word ', 100))) <= 200
             then 'ok the split check reads at most 200 characters of each earlier message; '
             else 'FAIL contact_split_tail; ' end;
  -- Version 10 ignores enclosing marks, keycaps and marks on ASCII letters, for checking only; Hindi vowel signs stay.
  r := r || case when private.contact_normalise(U&'dir\20DDectly 9\FE0F\20E3 ca\0301fe') = 'directly 9 cafe'
                  and private.contact_normalise(U&'\0915\093F\0924\093E\092C') = U&'\0915\093F\0924\093E\092C'
             then 'ok marks on ASCII letters and keycaps are ignored for checking, Hindi vowel signs are kept; '
             else 'FAIL v10 normalisation: ' || private.contact_normalise(U&'dir\20DDectly 9\FE0F\20E3 ca\0301fe') || '; ' end;
  -- Normalisation is for checking only: every invisible character is removed, nothing else visible is.
  r := r || case when private.contact_normalise(U&'a\200Eb\3164c\+0E0041d\001Ce\0085f' || chr(30) || 'g' || chr(31) || 'h')
                      = 'abcdef' || chr(30) || 'g' || chr(31) || 'h'
                  and private.contact_normalise(U&'\0915\093F\0924\093E\092C \0645\0631\062D\0628\0627 Hello') = lower(U&'\0915\093F\0924\093E\092C \0645\0631\062D\0628\0627 Hello')
             then 'ok normalisation removes invisible characters, keeps the separators and leaves Hindi and Arabic text intact; '
             else 'FAIL normalisation: ' || private.contact_normalise(U&'a\200Eb\3164c\+0E0041d\001Ce\0085f') || '; ' end;

  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@contact12.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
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
  perform public.admin_grant_sandbox_tokens(mb, 2000, 'contact12-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact12-b1-00001');
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact12-b2-00001');
  b3 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact12-b3-00001');
  b4 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '6 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact12-b4-00001');
  b5 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '7 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact12-b5-00001');
  b6 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '8 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact12-b6-00001');
  b7 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '9 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact12-b7-00001');
  b8 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '10 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact12-b8-00001');
  b9 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '11 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact12-b9-00001');
  b10 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '12 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact12-b10-0001');


  -- ===== CONTACT_EXAMPLES_V12 through the real chat trigger, one message at a time (each send is undone) =====
  for e in select * from (values
--V9ONLY--
  ) as x(t, k) loop
    begin
      insert into public.booking_messages (booking_id, body) values (b1, e.t);
      raise exception 'contact12-sent';
    exception
      when check_violation then
        get stacked diagnostics dt = pg_exception_detail;
        if e.k is null then fpos := fpos || format('[%s: %s] ', e.t, dt);
        elsif dt = 'contact:' || e.k then nref := nref + 1;
        else fneg := fneg || format('[%s: %s, expected %s] ', e.t, dt, e.k); end if;
      when others then
        if sqlerrm <> 'contact12-sent' then raise; end if;
        if e.k is null then nok := nok + 1; else fneg := fneg || format('[%s: sent] ', e.t); end if;
    end;
  end loop;
  r := r || case when fneg = '' then format('ok %s messages refused by the trigger with the expected kind (0 false negatives); ', nref)
             else 'FAIL false negatives: ' || fneg || '; ' end;
  r := r || case when fpos = '' then format('ok %s ordinary messages sent (0 false positives); ', nok)
             else 'FAIL false positives: ' || fpos || '; ' end;

  -- ===== Version 12: splits and bank requests through the real trigger, ordinary chat from both participants =====
  reset role;
  set local session_replication_role = replica;
  update public.booking_messages set created_at = created_at - interval '5 minutes' where booking_id = b1;
  set local session_replication_role = origin;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  foreach pair slice 1 in array array[['98 then 76', 'then 54 then 32', 'then 10'], ['nineeightseven', 'sixfivefour', 'threetwoonezero'],
                                       ['call 98765', 'and also 4321', 'and 0']] loop
    begin
      for i in 1 .. 3 loop
        if pair[i] <> '' then insert into public.booking_messages (booking_id, body) values (b2, pair[i]); end if;
      end loop;
      r := r || format('FAIL split %s was sent; ', array_to_string(pair, ' | '));
    exception when check_violation then
      get stacked diagnostics dt = pg_exception_detail;
      r := r || case when dt = 'contact:phone' then format('ok split %s is refused as a phone number; ', array_to_string(pair, ' | '))
                     else format('FAIL split %s detail %s; ', array_to_string(pair, ' | '), dt) end;
    end;
  end loop;
  insert into public.booking_messages (booking_id, body) values (b3, 'send it to my');
  begin
    insert into public.booking_messages (booking_id, body) values (b3, 'bank account');
    r := r || 'FAIL "send it to my" then "bank account" was sent; ';
  exception when check_violation then r := r || 'ok a bank-account request split over two messages is refused; ';
  end;
  insert into public.booking_messages (booking_id, body) values (b5, 'Options 699, 799, 999 and 1299');
  insert into public.booking_messages (booking_id, body) values (b5, 'refund to my bank account please');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b5, 'Basic 699, standard 1999, premium 999');
  -- Version 13 reads labelled quantities that line up as ten digits as a number (contact_guard_v13.sql).
  if to_regprocedure('private.contact_run_phone(text)') is null then
    insert into public.booking_messages (booking_id, body) values (b5, 'Level 98 reached, 76 coins, 543 points, 210 gems');
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b5, 'My bank account was debited twice for the app booking, can you check?');
  r := r || 'ok price lists, a refund to one''s own account, labelled quantities and a bank complaint send; ';

  reset role;
  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
