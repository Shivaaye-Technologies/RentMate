-- Contact-detail guard version 10 (migration 20261205180000): phone numbers across any punctuation, symbol or emoji
-- separator, keycaps and combining marks, more look-alike letters, phrase and fee variants, with the version 9 message
-- order and conversation lock unchanged. Always rolls back.
-- Every result must start with "ok".
-- GENERATED from supabase/tests/contact_guard_v10.template.sql by scripts/gen-contact-guard-v4-test.mjs: the examples are
-- CONTACT_EXAMPLES through CONTACT_EXAMPLES_V10 in apps/web/src/contactGuard.ts (the web test checks every one is here);
-- CONTACT_EXAMPLES_V10 alone is also sent through the real chat trigger, one message at a time.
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
             then 'FAIL a contact helper is executable by an API role; '
             else 'ok the v10 helpers are not executable by API roles; ' end;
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
  select u, u::text || '@contact10.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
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
  perform public.admin_grant_sandbox_tokens(mb, 2000, 'contact10-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact10-b1-00001');
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact10-b2-00001');
  b3 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact10-b3-00001');
  b4 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '6 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact10-b4-00001');
  b5 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '7 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact10-b5-00001');
  b6 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '8 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact10-b6-00001');
  b7 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '9 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact10-b7-00001');
  b8 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '10 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact10-b8-00001');
  b9 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '11 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact10-b9-00001');
  b10 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '12 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact10-b10-0001');


  -- ===== CONTACT_EXAMPLES_V10 through the real chat trigger, one message at a time (each send is undone) =====
  for e in select * from (values
--V9ONLY--
  ) as x(t, k) loop
    begin
      insert into public.booking_messages (booking_id, body) values (b1, e.t);
      raise exception 'contact10-sent';
    exception
      when check_violation then
        get stacked diagnostics dt = pg_exception_detail;
        if e.k is null then fpos := fpos || format('[%s: %s] ', e.t, dt);
        elsif dt = 'contact:' || e.k then nref := nref + 1;
        else fneg := fneg || format('[%s: %s, expected %s] ', e.t, dt, e.k); end if;
      when others then
        if sqlerrm <> 'contact10-sent' then raise; end if;
        if e.k is null then nok := nok + 1; else fneg := fneg || format('[%s: sent] ', e.t); end if;
    end;
  end loop;
  r := r || case when fneg = '' then format('ok %s messages refused by the trigger with the expected kind (0 false negatives); ', nref)
             else 'FAIL false negatives: ' || fneg || '; ' end;
  r := r || case when fpos = '' then format('ok %s ordinary messages sent (0 false positives); ', nok)
             else 'FAIL false positives: ' || fpos || '; ' end;

  -- ===== The stored message is never changed by normalisation =====
  insert into public.booking_messages (booking_id, body) values (b2, U&'Hello\200E there \0915\093F\0924\093E\092C!') returning id into m1;
  r := r || case when (select body from public.booking_messages where id = m1) = U&'Hello\200E there \0915\093F\0924\093E\092C!'
             then 'ok an allowed message is stored exactly as sent; ' else 'FAIL the stored body changed; ' end;
  insert into public.booking_messages (booking_id, body) values (b2, U&'Table 4\FE0F\20E3 at the cafe\0301 \2615') returning id into m1;
  r := r || case when (select body from public.booking_messages where id = m1) = U&'Table 4\FE0F\20E3 at the cafe\0301 \2615'
             then 'ok a message with a keycap, a combining accent and an emoji is stored exactly as sent; '
             else 'FAIL the stored body with marks changed; ' end;

  -- ===== One authoritative order: created_at is set under the conversation lock =====
  select created_at into t1 from public.booking_messages where id = m1;
  insert into public.booking_messages (booking_id, body) values (b2, 'second message') returning id, created_at into m2, t2;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b2, 'a reply') returning created_at into t3;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  r := r || case when t1 >= now() and t2 > t1 and t3 > t2
             then 'ok created_at is the clock time under the lock, later than every stored message of the conversation (both participants); '
             else format('FAIL created_at order: now %s, %s, %s, %s; ', now(), t1, t2, t3) end;
  r := r || case when (select prosrc from pg_proc where oid = 'private.reject_split_contact()'::regprocedure) like '%chat:b:%'
                  and (select prosrc from pg_proc where oid = 'private.reject_split_contact()'::regprocedure) like '%new.created_at := greatest(clock_timestamp()%'
             then 'ok the split check takes one lock per conversation and sets created_at under it; ' else 'FAIL lock or created_at assignment missing; ' end;

  -- ===== Messages that already read as a contact detail never switch the check off =====
  reset role;
  set local session_replication_role = replica;
  insert into public.booking_messages (booking_id, sender_id, body, kind) values (b3, mb, 'pay me', 'text'), (b3, mb, 'directly', 'text');
  set local session_replication_role = origin;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b3, '98765');
  begin
    insert into public.booking_messages (booking_id, body) values (b3, '43210');
    r := r || 'FAIL a split phone number after stored "pay me" "directly" was sent; ';
  exception when check_violation then r := r || 'ok a split phone number is refused even after messages that already read as a contact detail; ';
  end;

  -- ===== Phone numbers split by filler messages, stray digits, words split across messages =====
  foreach msg in array array['98765', 'ok', 'so', 'yes'] loop
    insert into public.booking_messages (booking_id, body) values (b4, msg);
  end loop;
  begin
    insert into public.booking_messages (booking_id, body) values (b4, '43210');
    r := r || 'FAIL a phone number split by three filler messages was sent; ';
  exception when check_violation then r := r || 'ok a phone number split by filler messages is refused; ';
  end;
  insert into public.booking_messages (booking_id, body) values (b5, 'see you at 5');
  insert into public.booking_messages (booking_id, body) values (b5, '98765');
  begin
    insert into public.booking_messages (booking_id, body) values (b5, '43210');
    r := r || 'FAIL a split phone number after a stray digit was sent; ';
  exception when check_violation then r := r || 'ok a split phone number after a stray digit is refused; ';
  end;
  insert into public.booking_messages (booking_id, body) values (b6, 'pay me di');
  begin
    insert into public.booking_messages (booking_id, body) values (b6, 'rectly');
    r := r || 'FAIL "pay me di" then "rectly" was sent; ';
  exception when check_violation then r := r || 'ok a word split across messages is read joined; ';
  end;

  -- The trigger allows 20 messages a minute per sender and now() is fixed in this transaction: age the messages stored
  -- so far by five minutes (order kept) so the version 10 checks below are not refused for speed.
  reset role;
  set local session_replication_role = replica;
  update public.booking_messages set created_at = created_at - interval '5 minutes' where booking_id in (b1, b2, b3, b4, b5, b6, b7);
  set local session_replication_role = origin;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  -- ===== Version 10: the sixth review's three real-trigger splits, keycaps, splits across replies, three-way splits =====
  foreach pair slice 1 in array array[[U&'98765 \+01F642', '43210', ''], ['98765:', '43210', ''], ['98765*', '*43210', ''],
                                       [U&'98765\20E3', '43210', ''], ['9876', '5 . 4321', '0']] loop
    begin
      for i in 1 .. 3 loop
        if pair[i] <> '' then insert into public.booking_messages (booking_id, body) values (b1, pair[i]); end if;
      end loop;
      r := r || format('FAIL split %s was sent; ', array_to_string(pair, ' | '));
    exception when check_violation then
      get stacked diagnostics dt = pg_exception_detail;
      r := r || case when dt = 'contact:phone' then format('ok split %s is refused as a phone number; ', array_to_string(pair, ' | '))
                     else format('FAIL split %s detail %s; ', array_to_string(pair, ' | '), dt) end;
    end;
  end loop;
  -- Across the other participant's reply: member "pay me di", companion "?", member "rectly".
  insert into public.booking_messages (booking_id, body) values (b8, 'pay me di');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b8, '?');
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    insert into public.booking_messages (booking_id, body) values (b8, 'rectly');
    r := r || 'FAIL "pay me di", a reply, then "rectly" was sent; ';
  exception when check_violation then r := r || 'ok a word split across the other participant''s reply is refused; ';
  end;
  insert into public.booking_messages (booking_id, body) values (b9, 'cancel the booking');
  insert into public.booking_messages (booking_id, body) values (b9, 'and');
  begin
    insert into public.booking_messages (booking_id, body) values (b9, 'pay me cash');
    r := r || 'FAIL a cancel-for-cash split over three messages was sent; ';
  exception when check_violation then r := r || 'ok a cancel-for-cash arrangement split over three messages is refused; ';
  end;
  -- An ordinary conversation with a booking number, parking, a cafe bill and UPI in the app, from both participants.
  insert into public.booking_messages (booking_id, body) values (b10, 'Booking #78345 confirmed for Saturday');
  insert into public.booking_messages (booking_id, body) values (b10, 'Parking is Rs 50 for 2 hours');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b10, 'Table 12 at 7pm');
  insert into public.booking_messages (booking_id, body) values (b10, 'Coffee was 180 and cake 220, so 400 total');
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b10, 'Is the UPI option in the app working today?');
  insert into public.booking_messages (booking_id, body) values (b10, 'I paid via UPI in the app, it went through');
  r := r || 'ok an ordinary booking, parking, cafe bill and in-app UPI conversation from both participants sends; ';

  -- ===== Legitimate split messages still send =====
  insert into public.booking_messages (booking_id, body) values (b7, 'Table 4');
  insert into public.booking_messages (booking_id, body) values (b7, 'at 7 pm');
  insert into public.booking_messages (booking_id, body) values (b7, 'Can I pay you');
  insert into public.booking_messages (booking_id, body) values (b7, 'directly in the app?');
  insert into public.booking_messages (booking_id, body) values (b7, 'Thanks!');
  r := r || 'ok an ordinary table booking, then an in-app payment question split in two and a courtesy follow-up send; ';

  reset role;
  select count(*) into n from public.booking_messages where booking_id in (b1, b2, b3, b4, b5, b6, b7, b8, b9, b10) and kind = 'text';
  r := r || case when n = 29 then 'ok only the 29 accepted messages were stored; ' else 'FAIL text rows ' || n || '; ' end;
  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
