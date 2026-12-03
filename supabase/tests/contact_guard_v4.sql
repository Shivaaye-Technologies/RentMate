-- Contact-detail guard versions 4 and 5 (migrations 20261203150000, 20261203170000 and 20261203180000). Always rolls back. Every result must start with "ok".
-- GENERATED from supabase/tests/contact_guard_v4.template.sql by scripts/gen-contact-guard-v4-test.mjs: the examples are
-- CONTACT_EXAMPLES through CONTACT_EXAMPLES_V5 in apps/web/src/contactGuard.ts (the web test checks every one is here).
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
    ('Call me 9876543210', 'phone'),
    ('mera no 98765 43210', 'phone'),
    ('+91 98-76-54-32-10', 'phone'),
    ('9.8.7.6.5.4.3.2.1.0', 'phone'),
    ('nine eight seven six five four three two', 'phone'),
    ('0091 22 1234 5678 9', 'phone'),
    ('asha.k@gmail.com', 'email'),
    ('pay me at asha@ybl', 'email'),
    ('follow @asha_travels', 'handle'),
    ('see www.example.org', 'link'),
    ('https://t.co/x', 'link'),
    ('my site is asha.in', 'link'),
    ('add me on WhatsApp', 'app'),
    ('insta pe aao', 'app'),
    ('send via paytm', 'app'),
    ('telegram?', 'app'),
    ('apna number do', 'phrase'),
    ('number bhejo', 'phrase'),
    (U&'\092E\0947\0930\093E \0928\0902\092C\0930 \0932\094B', 'phrase'),
    ('Let''s meet at Cafe Good Luck, FC Road at 5:30', null),
    ('Booking on 28-11-2026 18:30 for 2 hours', null),
    ('I paid 1000 tokens for 2 sessions', null),
    ('Sector 62, Noida 201301', null),
    ('I love instant noodles and hiking', null),
    ('One day I want to visit two cities', null),
    ('Price is 120 tokens per hour', null),
    ('', null),
    (U&'\092E\0947\0930\093E \096F\096E\096D\096C\096B\096A\0969\0968\0967\0966 \0939\0948', 'phone'),
    (U&'call \FF19\FF18\FF17\FF16\FF15\FF14\FF13\FF12\FF11\FF10', 'phone'),
    ('9,8,7,6,5,4,3,2,1,0', 'phone'),
    ('98765,43210', 'phone'),
    ('98765 then 43210', 'phone'),
    ('first 98765 and then 43210', 'phone'),
    ('011 2345 6789', 'phone'),
    ('+44 20 7946 0958', 'phone'),
    ('9876543210@paytm', 'phone'),
    ('abc at gmail dot com', 'email'),
    ('abc (at) gmail (dot) com', 'email'),
    ('asha[at]yahoo[dot]in', 'email'),
    ('mail me at gmail', 'email'),
    ('pay to asha@okicici', 'email'),
    ('send it to asha@ybl', 'email'),
    ('insta: @asha.k', 'handle'),
    (U&'DM \FF20asha_k', 'handle'),
    ('visit example dot com', 'link'),
    ('bit.ly/abc', 'link'),
    ('http://example.com', 'link'),
    ('UPI kar do', 'app'),
    ('gpay pe bhejo', 'app'),
    ('apna contact number do', 'phrase'),
    ('number de do yaar', 'phrase'),
    ('aapka no. kya hai', 'phrase'),
    ('call me on this', 'phrase'),
    ('mobile no?', 'phrase'),
    ('contact karo', 'phrase'),
    (U&'\0905\092A\0928\093E \0928\092E\094D\092C\0930 \092D\0947\091C\094B', 'phrase'),
    (U&'\0935\094D\0939\093E\091F\094D\0938\090F\092A \092A\0930 \092C\093E\0924 \0915\0930\094B', 'phrase'),
    ('Sorry about your no-show yesterday', null),
    ('Rates 1500 2000 2500 3000', null),
    ('Prices: 1,500 / 2,000 / 2,500', null),
    ('Call me. In the evening', null),
    ('Call me.In the evening is fine', null),
    ('my no is no', null),
    ('See you on 6/12/2026 7.30 pm', null),
    ('Booked for 2026-12-06 at 7:30', null),
    ('We met at 7 and talked for 2 hours', null),
    ('I work at Google', null),
    ('Room 204, floor 3, Sector 18', null),
    ('Batch of 2019, 2021 and 2023', null),
    ('Meet me at Starbucks. In 10 minutes', null),
    ('I interned at Outlook', null),
    ('Software engineer at Yahoo', null),
    ('Packages 750, 900, 1200 tokens', null),
    ('from 750 to 900 for 1200', null),
    ('There''s a red mark on the dot in the photo', null),
    ('Love that polka dot co-ord set', null),
    ('The dot com era was before my time', null),
    ('Plans: 600, 750, 900 and 1200', null),
    ('asha_k at gmail', 'email'),
    ('asha92 at yahoo', 'email'),
    ('asha.k at outlook', 'email'),
    ('email id on yahoo', 'email'),
    ('abc at gmail.com', 'email'),
    ('write to me @ gmail', 'email'),
    ('asha (dot) in', 'link'),
    ('visit example dot net', 'link'),
    ('98765, 43210', 'phone'),
    ('98765 or 43210', 'phone'),
    ('9876, 543210', 'phone'),
    ('98765 432l0', 'phone'),
    ('9876o 4321o', 'phone'),
    (U&'98\200B765\200B43\200B210', 'phone'),
    ('9 8 7 6 5 / 4 3 2 1 0', 'phone'),
    ('tg asha_r', 'app'),
    ('ig: asha.reads', 'app'),
    ('snap asha92', 'app'),
    ('find me on telegrm', 'app'),
    ('teligram pe aao', 'app'),
    ('add me on snap', 'app'),
    ('chat on tg?', 'app'),
    ('snap me later', 'app'),
    ('whtsapp karo', 'app'),
    ('my snapchet is the same name', 'app'),
    ('viber?', 'app'),
    ('let''s talk outside the app', 'phrase'),
    ('we can continue without rentmate', 'phrase'),
    ('app ke bahar baat karte hain', 'phrase'),
    ('pay me directly, cheaper', 'phrase'),
    ('direct booking is better', 'phrase'),
    ('follow me via my page', 'phrase'),
    ('Oh snap, I forgot my umbrella', null),
    ('I''ll take a snap of the menu for you', null),
    ('ig the cafe opens at 9', null),
    ('Tele serials are so boring', null),
    ('The cafe is outside the metro station', null),
    ('Is the app working for you?', null),
    ('I want to pay in cash for my coffee', null),
    ('Booking for 2 hours, 750 tokens, table for 4', null),
    ('See you at 7.30 pm at gate 2', null),
    ('Can we chat here about the plan?', null),
    ('Room 204 on floor 3', null),
    ('Is direct payment through the app safe?', null),
    ('Can I do a direct booking through the app?', null),
    ('add me on the booking please', null),
    ('follow me on the map, I''m at gate 3', null),
    ('Saw it on tele last night', null),
    ('snap me a photo of the menu', null),
    ('This is a personal chat', null),
    ('Direct booking through RentMate is easy', null),
    ('Can I pay you directly in the app?', null),
    ('Is the in-app wallet the only way to pay?', null),
    ('Direct payment in-app works for me', null),
    ('Add me on the booking for Saturday', null),
    ('Follow me on the route, I''m walking ahead', null),
    ('Reach me on the in-app call when you arrive', null),
    ('snap me the menu please', null),
    ('Snap me a pic of the entrance', null),
    ('Let''s keep this personal chat respectful', null),
    ('Please keep personal chats kind', null),
    ('We met outside the app store at Phoenix mall', null),
    ('We can continue without the app glitches now', null),
    ('I watched the match on tele', null),
    ('The tele serial starts at 9', null),
    ('Oh snap, my phone died', null),
    ('pay me directly, not through the app', 'phrase'),
    ('direct payment please, skip the app', 'phrase'),
    ('direct payment through the app? no, cash is better, don''t use the app', 'phrase'),
    ('Pay me direct, it''s cheaper', 'phrase'),
    ('let''s move to personal chat', 'phrase'),
    ('what''s your personal number', 'phrase'),
    ('share your personal id', 'phrase'),
    ('follow me on my page', 'phrase'),
    ('add me on gram', 'phrase'),
    ('follow me on the gram', 'app'),
    ('chat on tele?', 'app'),
    ('message me on tele', 'app'),
    ('snap me tonight', 'app'),
    ('snap me your id', 'app'),
    ('tg me after 9', 'app'),
    ('Not the app store, I mean let''s talk outside the app', 'phrase'),
    ('meet outside the app', 'phrase'),
    ('t g: asha_r', null),
    ('9 8 7 6 5 - 4 3 2 1 0', 'phone'),
    ('nine eight seven six five, four three two one zero', 'phone'),
    ('insta: asha.reads', 'app')
  ) as x(t, k) loop
    if private.contact_info(e.t) is distinct from e.k then
      bad := bad || format('[%s => %s, expected %s] ', e.t, coalesce(private.contact_info(e.t), 'null'), coalesce(e.k, 'null'));
    end if;
  end loop;
  r := r || case when bad = '' then 'ok all 165 shared examples agree with the app rules; ' else 'FAIL ' || bad || '; ' end;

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
  b1 := public.booking_request_with_tokens(svc, date_trunc('hour', now()) + interval '3 days', 60, 'Cafe', '', 'contact4-b1-00001');
  b2 := public.booking_request_with_tokens(svc, date_trunc('hour', now()) + interval '4 days', 60, 'Cafe', '', 'contact4-b2-00001');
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
  select string_agg(kind || ':' || body, ' | ' order by created_at, kind desc) into t
    from public.booking_messages where booking_id = b1 and kind = 'text';
  select count(*) into n from public.booking_messages where booking_id = b1 and kind = 'system';
  r := r || case when t = 'text:98765 | text:find me on' and n = 2
    then 'ok refused messages left no rows, and earlier messages are unchanged; '
    else 'FAIL rows ' || coalesce(t, 'null') || ' system=' || n || '; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
