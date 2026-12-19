-- Contact-detail guard version 4 (migrations 20261203150000 and 20261203170000); still true under version 5. Always rolls back. Every result must start with "ok".
-- GENERATED from supabase/tests/contact_guard_v4.template.sql by scripts/gen-contact-guard-v4-test.mjs: the examples are
-- CONTACT_EXAMPLES through CONTACT_EXAMPLES_V4 in apps/web/src/contactGuard.ts (the web test checks every one is here).
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  adm uuid := gen_random_uuid();
  m uuid; svc uuid; b1 uuid; b2 uuid; first_id uuid;
  r text := ''; bad text := ''; e record; dt text; hn text; n bigint; t text;
begin
  for e in select * from (values
--EXAMPLES--
  ) as x(t, k) loop
    if private.contact_info(e.t) is distinct from e.k then
      bad := bad || format('[%s => %s, expected %s] ', e.t, coalesce(private.contact_info(e.t), 'null'), coalesce(e.k, 'null'));
    end if;
  end loop;
  r := r || case when bad = '' then 'ok all --COUNT-- shared examples agree with the app rules; ' else 'FAIL ' || bad || '; ' end;

  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@contact4.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[a, b, cm, mb, adm]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max, is_tester)
  select u, 'Member', 30, 'friendship', 18, 60, true from unnest(array[a, b, cm, mb, adm]) u;
  insert into private.user_roles (user_id, role) values (adm, 'admin');
  insert into public.likes (liker_id, liked_id) values (a, b), (b, a);
  select id into m from public.matches where (user_a = a and user_b = b) or (user_a = b and user_b = a);

  set local role authenticated;
  -- ===== Dating chat (public.messages) =====
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  insert into public.messages (match_id, sender_id, body) values (m, a, 'nine eight seven') returning id into first_id;
  begin
    insert into public.messages (match_id, sender_id, body) values (m, a, 'six five four three');
    r := r || 'FAIL spelled-out number split across messages sent; ';
  exception when check_violation then
    get stacked diagnostics dt = pg_exception_detail, hn = pg_exception_hint;
    r := r || case when dt = 'contact:phone' and hn like '%split across messages%'
      then 'ok a spelled-out number split across chat messages is refused; ' else 'FAIL split detail ' || dt || '; ' end;
  end;
  select count(*) into n from public.messages where match_id = m;
  select body into t from public.messages where id = first_id;
  r := r || case when n = 1 and t = 'nine eight seven' then 'ok the earlier message is kept unchanged; '
    else 'FAIL history changed: ' || n || ' ' || coalesce(t, 'null') || '; ' end;
  -- The other person's messages are never combined with yours.
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  insert into public.messages (match_id, sender_id, body) values (m, b, 'six five four three two');
  r := r || 'ok the other person''s messages are not joined to yours; ';
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  insert into public.messages (match_id, sender_id, body) values (m, a, 'Coffee at 5:30?');
  insert into public.messages (match_id, sender_id, body) values (m, a, 'Table for 2');
  insert into public.messages (match_id, sender_id, body) values (m, a, 'Oh snap, I forgot my umbrella');
  insert into public.messages (match_id, sender_id, body) values (m, a, 'ig the cafe opens at 9');
  insert into public.messages (match_id, sender_id, body) values (m, a, 'Room 204 on floor 3');
  insert into public.messages (match_id, sender_id, body) values (m, a, 'Booking for 2 hours, 750 tokens');
  r := r || 'ok ordinary consecutive messages with numbers still send; ';
  -- Outside the window (older than 15 minutes, or more than 5 messages back) nothing is joined.
  insert into public.messages (match_id, sender_id, body) values (m, a, 'my lucky digits 98765');
  reset role;
  update public.messages set created_at = now() - interval '20 minutes' where match_id = m and body = 'my lucky digits 98765';
  set local role authenticated;
  insert into public.messages (match_id, sender_id, body) values (m, a, '43210 is the code on my locker');
  r := r || 'ok messages older than 15 minutes are not joined; ';

  -- ===== Booking chat (public.booking_messages), same rule on web and Android =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Friendly city guide', 'Delhi', 'Saket');
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'checked');
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(mb, 1000, 'contact4-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact4-b1-00001');
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact4-b2-00001');
  insert into public.booking_messages (booking_id, body) values (b1, '98765');
  begin
    insert into public.booking_messages (booking_id, body) values (b1, '43210');
    r := r || 'FAIL number split across booking messages sent; ';
  exception when check_violation then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'contact:phone' then 'ok a number split across booking messages is refused; ' else 'FAIL booking detail ' || dt || '; ' end;
  end;
  insert into public.booking_messages (booking_id, body) values (b2, '43210 people were at the concert');
  r := r || 'ok messages in another booking are not joined; ';
  insert into public.booking_messages (booking_id, body) values (b1, 'find me on');
  begin
    insert into public.booking_messages (booking_id, body) values (b1, 'telegrm');
    r := r || 'FAIL app name completed across messages; ';
  exception when check_violation then r := r || 'ok an app name completed across messages is refused; ';
  end;
  begin
    insert into public.booking_messages (booking_id, body) values (b1, 'tg asha_r');
    r := r || 'FAIL telegram shorthand sent; ';
  exception when check_violation then r := r || 'ok telegram shorthand with a handle is refused; ';
  end;
  begin
    insert into public.booking_messages (booking_id, body) values (b1, 'lets talk outside the app');
    r := r || 'FAIL off-platform move sent; ';
  exception when check_violation then r := r || 'ok moving the chat off the platform is refused; ';
  end;
  reset role;
  perform private.booking_system_message(b1, 'Booking 98765 confirmed.');
  r := r || 'ok system messages are not screened; ';
  -- b1 holds the automatic "Booking requested" notice, '98765', 'find me on' and the system message above.
  -- Rows inserted in one transaction share created_at before v9 (now()); the tie-break must be a column that differs
  -- between them, or the order is unspecified. body is distinct here and '9' sorts before 'f' in the C and UTF-8 collations.
  select string_agg(kind || ':' || body, ' | ' order by created_at, body) into t
    from public.booking_messages where booking_id = b1 and kind = 'text';
  select count(*) into n from public.booking_messages where booking_id = b1 and kind = 'system';
  r := r || case when t = 'text:98765 | text:find me on' and n = 2
    then 'ok refused messages left no rows, and earlier messages are unchanged; '
    else 'FAIL rows ' || coalesce(t, 'null') || ' system=' || n || '; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
