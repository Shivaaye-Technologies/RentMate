-- Contact-detail guard version 9 (migration 20261205090000): one normalisation, group-aware phone numbers, fee
-- avoidance, words split across messages, and one authoritative message order per conversation. Always rolls back.
-- Every result must start with "ok".
-- GENERATED from supabase/tests/contact_guard_v9.template.sql by scripts/gen-contact-guard-v4-test.mjs: the examples are
-- CONTACT_EXAMPLES through CONTACT_EXAMPLES_V9 in apps/web/src/contactGuard.ts (the web test checks every one is here);
-- CONTACT_EXAMPLES_V9 alone is also sent through the real chat trigger, one message at a time.
-- Also run on a real PostgreSQL server by scripts/test-db-postgres.sh.
do $$
declare
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  adm uuid := gen_random_uuid();
  svc uuid; b1 uuid; b2 uuid; b3 uuid; b4 uuid; b5 uuid; b6 uuid; b7 uuid;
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
             then 'FAIL a v9 helper is executable by an API role; '
             else 'ok the v9 helpers are not executable by API roles; ' end;
  -- Normalisation is for checking only: every invisible character is removed, nothing else visible is.
  r := r || case when private.contact_normalise(U&'a\200Eb\3164c\+0E0041d\001Ce\0085f' || chr(30) || 'g' || chr(31) || 'h')
                      = 'abcdef' || chr(30) || 'g' || chr(31) || 'h'
                  and private.contact_normalise(U&'\0915\093F\0924\093E\092C \0645\0631\062D\0628\0627 Hello') = lower(U&'\0915\093F\0924\093E\092C \0645\0631\062D\0628\0627 Hello')
             then 'ok normalisation removes invisible characters, keeps the separators and leaves Hindi and Arabic text intact; '
             else 'FAIL normalisation: ' || private.contact_normalise(U&'a\200Eb\3164c\+0E0041d\001Ce\0085f') || '; ' end;

  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@contact9.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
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
  perform public.admin_grant_sandbox_tokens(mb, 2000, 'contact9-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact9-b1-00001');
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact9-b2-00001');
  b3 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact9-b3-00001');
  b4 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '6 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact9-b4-00001');
  b5 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '7 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact9-b5-00001');
  b6 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '8 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact9-b6-00001');
  b7 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '9 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact9-b7-00001');


  -- ===== CONTACT_EXAMPLES_V9 through the real chat trigger, one message at a time (each send is undone) =====
  for e in select * from (values
--V9ONLY--
  ) as x(t, k) loop
    begin
      insert into public.booking_messages (booking_id, body) values (b1, e.t);
      raise exception 'contact9-sent';
    exception
      when check_violation then
        get stacked diagnostics dt = pg_exception_detail;
        if e.k is null then fpos := fpos || format('[%s: %s] ', e.t, dt);
        elsif dt = 'contact:' || e.k then nref := nref + 1;
        else fneg := fneg || format('[%s: %s, expected %s] ', e.t, dt, e.k); end if;
      when others then
        if sqlerrm <> 'contact9-sent' then raise; end if;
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

  -- ===== Legitimate split messages still send =====
  insert into public.booking_messages (booking_id, body) values (b7, 'Table 4');
  insert into public.booking_messages (booking_id, body) values (b7, 'at 7 pm');
  insert into public.booking_messages (booking_id, body) values (b7, 'Can I pay you');
  insert into public.booking_messages (booking_id, body) values (b7, 'directly in the app?');
  insert into public.booking_messages (booking_id, body) values (b7, 'Thanks!');
  r := r || 'ok an ordinary table booking, then an in-app payment question split in two and a courtesy follow-up send; ';

  reset role;
  select count(*) into n from public.booking_messages where booking_id in (b1, b2, b3, b4, b5, b6, b7) and kind = 'text';
  r := r || case when n = 18 then 'ok only the 18 accepted messages were stored; ' else 'FAIL text rows ' || n || '; ' end;
  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
