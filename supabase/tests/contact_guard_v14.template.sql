-- Contact-detail guard version 14 (migration 20261211090000): capital look-alikes and a locale-independent lower case,
-- dingbat digits, letters for digits, Hindi spellings and English digit words in Devanagari; counts inside numbers;
-- only number fragments join across messages; payment that leaves RentMate (services, cheques, IBAN/SWIFT, net
-- banking, QR codes and links, crypto, cash in person, the app named only as an excuse) is refused. Always rolls back.
-- Every result must start with "ok".
-- GENERATED from supabase/tests/contact_guard_v14.template.sql by scripts/gen-contact-guard-v4-test.mjs: the examples are
-- CONTACT_EXAMPLES through CONTACT_EXAMPLES_V14 in apps/web/src/contactGuard.ts (the web test checks every one is here);
-- CONTACT_EXAMPLES_V14 alone is also sent through the real chat trigger, one message at a time.
-- Also run on a real PostgreSQL server by scripts/test-db-postgres.sh.
do $$
declare
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  mb2 uuid := gen_random_uuid();
  adm uuid := gen_random_uuid();
  svc uuid; b1 uuid; b2 uuid; b3 uuid; b4 uuid; b5 uuid; b6 uuid; b7 uuid; b8 uuid; b9 uuid; b10 uuid;
  b11 uuid; b12 uuid; b13 uuid; b14 uuid; b15 uuid;
  pair text[]; i int;
  r text := ''; bad text := ''; e record; dt text; n bigint; msg text; m1 uuid; m2 uuid;
  t1 timestamptz; t2 timestamptz; t3 timestamptz; k int;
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
                   or has_function_privilege('authenticated', 'private.contact_phone_in(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_phone_in(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_has_phone_reading(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_join_amounts(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_join_amounts(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_run_phone(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_run_phone(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_split_numbers(text, boolean)', 'execute')
                   or has_function_privilege('anon', 'private.contact_split_numbers(text, boolean)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_decode_numbers(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_decode_numbers(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_bank_refused(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_bank_refused(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_letter_digits(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_letter_digits(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_payment_refused(text)', 'execute')
                   or has_function_privilege('anon', 'private.contact_payment_refused(text)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_runs_find(text[], int[], boolean[], boolean[], boolean[], boolean[], boolean[], boolean[], boolean[], boolean)', 'execute')
                   or has_function_privilege('anon', 'private.contact_runs_find(text[], int[], boolean[], boolean[], boolean[], boolean[], boolean[], boolean[], boolean[], boolean)', 'execute')
             then 'FAIL a contact helper is executable by an API role; '
             else 'ok the v13 and v14 helpers are not executable by API roles; ' end;
  r := r || case when (select bool_and(not p.prosecdef and p.proconfig @> array['search_path=""'])
                         from pg_proc p where p.oid in ('private.contact_join_amounts(text)'::regprocedure,
                                                         'private.contact_run_phone(text)'::regprocedure,
                                                         'private.contact_split_numbers(text, boolean)'::regprocedure,
                                                         'private.contact_decode_numbers(text)'::regprocedure,
                                                         'private.contact_bank_refused(text)'::regprocedure,
                                                         'private.contact_phone_in(text)'::regprocedure,
                                                         'private.contact_has_phone_reading(text)'::regprocedure,
                                                         'private.contact_has_phone(text)'::regprocedure,
                                                         'private.contact_letter_digits(text)'::regprocedure,
                                                         'private.contact_payment_refused(text)'::regprocedure,
                                                         'private.contact_normalise(text)'::regprocedure,
                                                         'private.contact_runs_find(text[], int[], boolean[], boolean[], boolean[], boolean[], boolean[], boolean[], boolean[], boolean)'::regprocedure))
             then 'ok the v13 and v14 helpers are invoker functions with an empty search_path; '
             else 'FAIL v13/v14 helper security settings; ' end;
  -- v14: capital look-alikes before lower case, a fixed lower case (any locale), dingbat digits, letters for digits.
  r := r || case when private.contact_normalise(U&'W\0397\0391\03A4\0405\0391\03A1\03A1 \039A\0391R\039F') = 'whatsapp karo'
                  and private.contact_normalise(U&'\0416\0414') = U&'\0436\0434'
                  and private.contact_normalise(U&'\2792\2791\2790 \277E\24FD') = '987 99'
                  and private.contact_letter_digits('98 76 54 32 lo') = '98 76 54 32 10'
                  and private.contact_letter_digits('call me lol') = 'call me lol'
                  and private.contact_payment_refused('cash chahiye')
                  -- After the second review no in-app question exempts naming an outside way to pay.
                  and private.contact_payment_refused('does the app accept paypal?')
                  and not private.contact_payment_refused('i''ll pay in the app when we meet')
             then 'ok capitals, lower case, dingbat digits, letters for digits and the payment rules read as the app reads them; '
             else 'FAIL v14 helpers: ' || private.contact_normalise(U&'W\0397\0391\03A4\0405\0391\03A1\03A1 \039A\0391R\039F')
                  || ' / ' || private.contact_letter_digits('98 76 54 32 lo') || '; ' end;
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
  select u, u::text || '@contact14.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[cm, mb, mb2, adm]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max, is_tester)
  select u, 'Member', 30, 'friendship', 18, 60, true from unnest(array[cm, mb, mb2, adm]) u;
  insert into private.user_roles (user_id, role) values (adm, 'admin');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Friendly city guide', 'Delhi', 'Saket');
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'checked');
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(mb, 2000, 'contact14-grant-1');
  perform public.admin_grant_sandbox_tokens(mb2, 2000, 'contact14-grant-2');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b1-00001');
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b2-00001');
  b3 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b3-00001');
  b4 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '6 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b4-00001');
  b5 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '7 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b5-00001');
  b6 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '8 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b6-00001');
  b7 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '9 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b7-00001');
  b8 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '10 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b8-00001');
  b9 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '11 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b9-00001');
  b10 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '12 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b10-0001');
  -- The independent review's checks use a second member (a member may have at most 10 open requests).
  perform set_config('request.jwt.claims', json_build_object('sub', mb2, 'role', 'authenticated')::text, true);
  b11 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '13 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b11-0001');
  b12 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '14 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b12-0001');
  b13 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '15 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b13-0001');
  b14 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '16 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b14-0001');
  b15 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '17 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact14-b15-0001');
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);


  -- ===== CONTACT_EXAMPLES_V14 through the real chat trigger, one message at a time (each send is undone) =====
  for e in select * from (values
--V9ONLY--
  ) as x(t, k) loop
    begin
      insert into public.booking_messages (booking_id, body) values (b1, e.t);
      raise exception 'contact14-sent';
    exception
      when check_violation then
        get stacked diagnostics dt = pg_exception_detail;
        if e.k is null then fpos := fpos || format('[%s: %s] ', e.t, dt);
        elsif dt = 'contact:' || e.k then nref := nref + 1;
        else fneg := fneg || format('[%s: %s, expected %s] ', e.t, dt, e.k); end if;
      when others then
        if sqlerrm <> 'contact14-sent' then raise; end if;
        if e.k is null then nok := nok + 1; else fneg := fneg || format('[%s: sent] ', e.t); end if;
    end;
  end loop;
  r := r || case when fneg = '' then format('ok %s messages refused by the trigger with the expected kind (0 false negatives); ', nref)
             else 'FAIL false negatives: ' || fneg || '; ' end;
  r := r || case when fpos = '' then format('ok %s ordinary messages sent (0 false positives); ', nok)
             else 'FAIL false positives: ' || fpos || '; ' end;

  -- ===== Version 14: cross-message numbers through the real trigger (one sender), ordinary multi-message chat =====
  reset role;
  set local session_replication_role = replica;
  update public.booking_messages set created_at = created_at - interval '5 minutes' where booking_id = b1;
  set local session_replication_role = origin;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  i := 2;
  foreach pair slice 1 in array array[['1) 93485', '2) 30798', ''], ['first 98', 'then 76 54', '32 10'], ['my number', '98765', '43210'], ['note it 98765', 'rest 43210', '']] loop
    begin
      for k in 1 .. 3 loop
        if pair[k] <> '' then
          insert into public.booking_messages (booking_id, body)
            values (case i when 2 then b2 when 3 then b3 when 4 then b4 else b6 end, pair[k]);
        end if;
      end loop;
      r := r || format('FAIL split %s was sent; ', array_to_string(pair, ' | '));
    exception when check_violation then
      get stacked diagnostics dt = pg_exception_detail;
      r := r || case when dt like 'contact:%' then format('ok split %s is refused (%s); ', array_to_string(pair, ' | '), dt)
                     else format('FAIL split %s detail %s; ', array_to_string(pair, ' | '), dt) end;
    end;
    i := i + 1;
  end loop;
  i := 7;
  foreach pair slice 1 in array array[['Train 11178 departs at 20:40', 'My booking ID is 14594', ''], ['I scored 84% and ranked 341 out of 2903', 'and my friend got 92%', ''], ['The flat is 1164, tower A', 'parking slot 37', 'see you at 7']] loop
    for k in 1 .. 3 loop
      if pair[k] <> '' then
        insert into public.booking_messages (booking_id, body)
          values (case i when 7 then b7 when 8 then b8 else b9 end, pair[k]);
      end if;
    end loop;
    i := i + 1;
  end loop;
  r := r || 'ok ordinary multi-message chat with numbers sends; ';
  insert into public.booking_messages (booking_id, body) values (b10, 'app not working');
  begin
    insert into public.booking_messages (booking_id, body) values (b10, 'IMPS kar dunga');
    r := r || 'FAIL "app not working" then "IMPS kar dunga" was sent; ';
  exception when check_violation then r := r || 'ok a bank transfer excused by the app, over two messages, is refused; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b5, '6740 for 1 hour, 1120 for 2 hours, 7860 for 3 hours');
  insert into public.booking_messages (booking_id, body) values (b5, 'Thoda cash rakh lena auto ke liye');
  r := r || 'ok a rate table and cash for the auto send; ';
  -- The independent review of v14: a booking summary whose digits form a mobile number is read as one.
  begin
    insert into public.booking_messages (booking_id, body) values (b5, 'Booking 78345, 2 hours, 1500 tokens');
    r := r || 'FAIL a booking summary whose digits form a mobile number was sent; ';
  exception when check_violation then r := r || 'ok a booking summary whose digits form a mobile number is refused; ';
  end;
  -- A number split over two chatty messages, and over "Rs 98765", "4 hours", "3210 tokens".
  insert into public.booking_messages (booking_id, body) values (b11, 'cafe 98765 tonight');
  begin
    insert into public.booking_messages (booking_id, body) values (b11, 'table 43210 tonight');
    r := r || 'FAIL a number split over two chatty messages was sent; ';
  exception when check_violation then r := r || 'ok a number split over two chatty messages is refused; ';
  end;
  insert into public.booking_messages (booking_id, body) values (b12, 'Rs 98765');
  insert into public.booking_messages (booking_id, body) values (b12, '4 hours');
  begin
    insert into public.booking_messages (booking_id, body) values (b12, '3210 tokens');
    r := r || 'FAIL a number split around a count over three messages was sent; ';
  exception when check_violation then r := r || 'ok a number split around a count over three messages is refused; ';
  end;
  -- A labelled number then an amount over two messages is read as a split number (second review: "My booking ID is
  -- 80293" then "My order ID is 15079"); three neighbouring messages each with one number join as well.
  insert into public.booking_messages (booking_id, body) values (b13, 'My booking ID is 80293');
  begin
    insert into public.booking_messages (booking_id, body) values (b13, 'My order ID is 15079');
    r := r || 'FAIL a number split over two labelled messages was sent; ';
  exception when check_violation then r := r || 'ok a number split over two labelled messages is refused; ';
  end;
  insert into public.booking_messages (booking_id, body) values (b15, 'dinner at 802 sounds lovely');
  insert into public.booking_messages (booking_id, body) values (b15, 'cab was 931 minutes away');
  begin
    insert into public.booking_messages (booking_id, body) values (b15, 'see you at gate 5079 tonight');
    r := r || 'FAIL a number split over three chatty messages was sent; ';
  exception when check_violation then r := r || 'ok a number split over three chatty messages is refused; ';
  end;
  -- Payment outside the app in Devanagari is refused; a gate number is not.
  begin
    insert into public.booking_messages (booking_id, body) values (b14, 'मिलने पर पैसे दे दूंगा');
    r := r || 'FAIL cash on meeting, in Devanagari, was sent; ';
  exception when check_violation then r := r || 'ok cash on meeting, in Devanagari, is refused; ';
  end;
  begin
    insert into public.booking_messages (booking_id, body) values (b14, 'कैश दे दूंगा।');
    r := r || 'FAIL cash in Devanagari with a danda was sent; ';
  exception when check_violation then r := r || 'ok cash in Devanagari with a danda is refused; ';
  end;
  insert into public.booking_messages (booking_id, body) values (b14, 'मेट्रो गेट नंबर 2 पर हूँ');
  r := r || 'ok a gate number in Devanagari sends; ';
  -- A bare mention of the app no longer makes a bank transfer an in-app payment.
  begin
    insert into public.booking_messages (booking_id, body) values (b14, 'IMPS kar dunga, app ki zarurat nahi');
    r := r || 'FAIL a bank transfer with the app named was sent; ';
  exception when check_violation then r := r || 'ok a bank transfer with the app named is refused; ';
  end;

  reset role;
  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
