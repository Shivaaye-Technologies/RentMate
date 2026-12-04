-- Contact-detail guard version 6 (migration 20261203200000), on top of the rolling check and its lock (20261203150000,
-- 20261203170000). Always rolls back. Every result must start with "ok".
-- GENERATED from supabase/tests/contact_guard_v6.template.sql by scripts/gen-contact-guard-v4-test.mjs: the examples are
-- CONTACT_EXAMPLES through CONTACT_EXAMPLES_V6 in apps/web/src/contactGuard.ts (the web test checks every one is here).
do $$
declare
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  adm uuid := gen_random_uuid();
  svc uuid; b1 uuid; b2 uuid;
  r text := ''; bad text := ''; e record; dt text; n bigint; msg text; ok_sent int := 0;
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
  select u, u::text || '@contact6.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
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
  perform public.admin_grant_sandbox_tokens(mb, 1000, 'contact6-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact6-b1-00001');
  -- A second conversation: in this one test transaction every message shares now(), so the order in which the split
  -- check joins earlier messages is arbitrary; one scenario per conversation keeps the joined text deterministic.
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact6-b2-00001');

  -- ===== The review's seven ordinary messages send through the real chat triggers, one after another =====
  -- The two in-app payment questions come last: from version 8 (20261204120000), once a member has sent an in-app
  -- payment sentence, only another such sentence or courtesy may follow in the same turn until someone replies.
  foreach msg in array array[
    'add me on the booking please', 'follow me on the map, I''m at gate 3', 'Saw it on tele last night',
    'snap me a photo of the menu', 'This is a personal chat',
    'Is direct payment through the app safe?', 'Can I do a direct booking through the app?'] loop
    begin
      insert into public.booking_messages (booking_id, body) values (b1, msg);
      ok_sent := ok_sent + 1;
    exception when check_violation then r := r || format('FAIL refused: %s; ', msg);
    end;
  end loop;
  r := r || case when ok_sent = 7 then 'ok the seven ordinary messages send, including consecutively; ' else '' end;

  -- ===== Splits under the new rules are still refused, with the contact detail named =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b1, 'follow me');
  begin
    insert into public.booking_messages (booking_id, body) values (b1, 'on my page');
    r := r || 'FAIL a split off-platform invitation was sent; ';
  exception when check_violation then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'contact:phrase' then 'ok "follow me" then "on my page" is refused; ' else 'FAIL detail ' || dt || '; ' end;
  end;
  insert into public.booking_messages (booking_id, body) values (b2, 'message me');
  begin
    insert into public.booking_messages (booking_id, body) values (b2, 'on tele');
    r := r || 'FAIL a split Telegram invitation was sent; ';
  exception when check_violation then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'contact:app' then 'ok "message me" then "on tele" is refused; ' else 'FAIL detail ' || dt || '; ' end;
  end;
  begin
    insert into public.booking_messages (booking_id, body) values (b1, 'pay me directly, not through the app');
    r := r || 'FAIL a negated in-app payment was sent; ';
  exception when check_violation then r := r || 'ok "not through the app" cancels the in-app exemption; ';
  end;

  -- ===== The second review's payment bypasses are refused through the real chat triggers =====
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  foreach msg in array array[
    'pay me directly lol, through the app is a scam', 'Direct payment is better, through the app is expensive',
    'I''ll pay you outside, in the app fees are high', 'direct deal, in app costs extra'] loop
    begin
      insert into public.booking_messages (booking_id, body) values (b2, msg);
      r := r || format('FAIL sent: %s; ', msg);
    exception when check_violation then
      get stacked diagnostics dt = pg_exception_detail;
      if dt <> 'contact:phrase' then r := r || format('FAIL detail %s for %s; ', dt, msg); end if;
    end;
  end loop;
  r := r || 'ok the four payment bypasses are refused; ';

  -- ===== Nothing refused was stored, and nothing earlier changed =====
  reset role;
  select count(*) into n from public.booking_messages where booking_id in (b1, b2) and kind = 'text';
  r := r || case when n = 9 then 'ok refused messages left no rows and earlier messages are unchanged; '
    else 'FAIL text rows ' || n || '; ' end;
  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
