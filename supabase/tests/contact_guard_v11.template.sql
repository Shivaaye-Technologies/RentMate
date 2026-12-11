-- Contact-detail guard version 11 (migration 20261207120000): digit groups read within a 40-character window, spoken
-- digits next to written ones, Hindi digit words, Unicode look-alikes, fewer false refusals (a bank account mentioned,
-- needing cash, price lists) and a split check that reads only the end of each earlier message. Always rolls back.
-- Every result must start with "ok".
-- GENERATED from supabase/tests/contact_guard_v11.template.sql by scripts/gen-contact-guard-v4-test.mjs: the examples are
-- CONTACT_EXAMPLES through CONTACT_EXAMPLES_V11 in apps/web/src/contactGuard.ts (the web test checks every one is here);
-- CONTACT_EXAMPLES_V11 alone is also sent through the real chat trigger, one message at a time.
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
             then 'FAIL a contact helper is executable by an API role; '
             else 'ok the v11 helpers are not executable by API roles; ' end;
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
  select u, u::text || '@contact11.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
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
  perform public.admin_grant_sandbox_tokens(mb, 2000, 'contact11-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact11-b1-00001');
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact11-b2-00001');
  b3 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact11-b3-00001');
  b4 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '6 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact11-b4-00001');
  b5 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '7 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact11-b5-00001');
  b6 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '8 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact11-b6-00001');
  b7 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '9 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact11-b7-00001');
  b8 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '10 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact11-b8-00001');
  b9 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '11 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact11-b9-00001');
  b10 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '12 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact11-b10-0001');


  -- ===== CONTACT_EXAMPLES_V11 through the real chat trigger, one message at a time (each send is undone) =====
  for e in select * from (values
--V9ONLY--
  ) as x(t, k) loop
    begin
      insert into public.booking_messages (booking_id, body) values (b1, e.t);
      raise exception 'contact11-sent';
    exception
      when check_violation then
        get stacked diagnostics dt = pg_exception_detail;
        if e.k is null then fpos := fpos || format('[%s: %s] ', e.t, dt);
        elsif dt = 'contact:' || e.k then nref := nref + 1;
        else fneg := fneg || format('[%s: %s, expected %s] ', e.t, dt, e.k); end if;
      when others then
        if sqlerrm <> 'contact11-sent' then raise; end if;
        if e.k is null then nok := nok + 1; else fneg := fneg || format('[%s: sent] ', e.t); end if;
    end;
  end loop;
  r := r || case when fneg = '' then format('ok %s messages refused by the trigger with the expected kind (0 false negatives); ', nref)
             else 'FAIL false negatives: ' || fneg || '; ' end;
  r := r || case when fpos = '' then format('ok %s ordinary messages sent (0 false positives); ', nok)
             else 'FAIL false positives: ' || fpos || '; ' end;

  -- ===== Version 11: window splits through the real trigger, the bounded split check, ordinary number-heavy chat =====
  -- Age the messages so far so the 20-a-minute limit does not refuse the checks below.
  reset role;
  set local session_replication_role = replica;
  update public.booking_messages set created_at = created_at - interval '5 minutes' where booking_id = b1;
  set local session_replication_role = origin;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  foreach pair slice 1 in array array[['98765 something', '43210', ''], ['nine 8 seven', '6 five 4 three 2 one 0', ''],
                                       ['987 then', '654 then', '3210']] loop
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
  -- A long earlier message is read only at its end: a number at the very start of a 600-character message does not join
  -- the next message; one at the end does.
  insert into public.booking_messages (booking_id, body) values (b3, '98765 ' || repeat('lovely evening at the cafe ', 22));
  insert into public.booking_messages (booking_id, body) values (b3, '43210 is my table number');
  r := r || 'ok a number at the start of a long earlier message is beyond the split lookback; ';
  insert into public.booking_messages (booking_id, body) values (b4, repeat('lovely evening at the cafe ', 22) || '98765');
  begin
    insert into public.booking_messages (booking_id, body) values (b4, '43210');
    r := r || 'FAIL a split number at the end of a long message was sent; ';
  exception when check_violation then r := r || 'ok a split number at the end of a long earlier message is refused; ';
  end;
  -- Ordinary number-heavy chat from both participants.
  insert into public.booking_messages (booking_id, body) values (b5, 'Options: 750 / 900 / 1200 / 1500');
  -- Version 14 (after its independent review) reads this summary as a number: its digits form a mobile number and it
  -- cannot be told apart from "booking 98765, 4 hours, 3210 coins" (KIND_CHANGES in scripts/gen-contact-guard-v4-test.mjs).
  if to_regprocedure('private.contact_payment_refused(text)') is null then
    insert into public.booking_messages (booking_id, body) values (b5, 'Booking 78345, 2 hours, 1500 tokens');
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b5, 'Train 12627 platform 4, coach 63, seat 72');
  insert into public.booking_messages (booking_id, body) values (b5, 'We need cash. Any ATM nearby?');
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b5, 'My bank account was debited twice for the app booking, can you check?');
  r := r || 'ok price lists, a booking summary, a train seat, needing cash and a bank complaint send; ';

  reset role;
  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
