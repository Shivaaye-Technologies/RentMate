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
    ('insta: asha.reads', 'app'),
    ('pay me directly lol, through the app is a scam', 'phrase'),
    ('Direct payment is better, through the app is expensive', 'phrase'),
    ('I''ll pay you outside, in the app fees are high', 'phrase'),
    ('direct deal, in app costs extra', 'phrase'),
    ('I''m on tele, asha_r', 'app'),
    ('wa pe aao', 'app'),
    ('pay me directly', 'phrase'),
    ('direct payment please', 'phrase'),
    ('direct deal?', 'phrase'),
    ('Pay me direct, it''s cheaper', 'phrase'),
    ('pay you directly, skip the app', 'phrase'),
    ('pay me directly, not through the app', 'phrase'),
    ('direct booking is better, no app fee', 'phrase'),
    ('let''s talk outside the app', 'phrase'),
    ('meet outside the app', 'phrase'),
    ('let''s chat off the app', 'phrase'),
    ('continue without rentmate', 'phrase'),
    ('app ke bahar baat karte hain', 'phrase'),
    ('move to personal chat', 'phrase'),
    ('what''s your personal number', 'phrase'),
    ('share your personal id', 'phrase'),
    ('follow me on my page', 'phrase'),
    ('add me on gram', 'phrase'),
    ('follow me on the gram', 'app'),
    ('chat on tele', 'app'),
    ('message me on tele', 'app'),
    ('find me on tele', 'app'),
    ('snap me tonight', 'app'),
    ('snap me your id', 'app'),
    ('tg me', 'app'),
    ('tg asha_r', 'app'),
    ('ig: asha.reads', 'app'),
    ('insta asha_r', 'app'),
    ('my insta is asha_r', 'app'),
    ('whatsapp me', 'app'),
    ('telegrm', 'app'),
    ('teligram pe', 'app'),
    ('snapchet', 'app'),
    ('9876543210', 'phone'),
    ('98765 43210', 'phone'),
    ('9 8 7 6 5 4 3 2 1 0', 'phone'),
    ('nine eight seven six five four three two one zero', 'phone'),
    ('98765.432l0', 'phone'),
    ('asha@gmail.com', 'email'),
    ('asha at gmail dot com', 'email'),
    ('@asha_r', 'handle'),
    ('gpay me', 'app'),
    ('upi id?', 'app'),
    ('call me on 98765-43210', 'phone'),
    ('text me at nine eight seven six five 43210', case when to_regprocedure('private.contact_phone_in(text)') is not null then 'phone' else 'phrase' end),
    ('on tele asha_r', 'app'),
    ('pay me directly through the app is expensive', 'phrase'),
    ('direct payment through the app? no, pay me directly', 'phrase'),
    ('pay me directly through the app jk', 'phrase'),
    ('direct payment in app, just kidding, gpay', 'app'),
    ('Direct booking via the app costs more, pay me direct', 'phrase'),
    ('pay me directly but through the app is fine for others', 'phrase'),
    ('direct deal in the app lol', 'phrase'),
    ('I''m on tele: asha_r', 'app'),
    ('tg pe msg karo', 'app'),
    ('insta pe aao', 'app'),
    ('Is direct payment through the app safe?', null),
    ('Can I do a direct booking through the app?', null),
    ('add me on the booking please', null),
    ('follow me on the map, I''m at gate 3', null),
    ('Saw it on tele last night', null),
    ('snap me a photo of the menu', null),
    ('This is a personal chat', null),
    ('Can I book you directly for Saturday?', null),
    ('Is direct booking available for Sunday?', 'phrase'),
    ('I paid through the app already', null),
    ('Payment done in the app, check your wallet', null),
    ('Will you accept direct payment of the tip in the app?', null),
    ('Direct message me here when you reach', null),
    ('Directly come to gate 2', null),
    ('I will reach directly at the cafe', null),
    ('Can you share the map location in the app?', null),
    ('Open the map and follow the blue dot', null),
    ('I''m sharing my live location in the app', null),
    ('The route on the map shows 20 minutes', null),
    ('Can you click a photo of the entrance?', null),
    ('Send me a pic of the table in this chat', null),
    ('Snap a selfie with the cake for me!', null),
    ('Oh snap, I''m late', null),
    ('That''s my personal favourite cafe', null),
    ('Personal question: do you like coffee?', null),
    ('Keep it personal and respectful', null),
    ('This conversation feels personal', null),
    ('Is this chat private and personal?', null),
    ('I prefer a personal touch', null),
    ('We met through the app', null),
    ('Outside the cafe there is parking', null),
    ('Let''s meet outside the mall entrance', null),
    ('Meet me outside gate 3', null),
    ('I''ll wait outside the metro', null),
    ('The app crashed, I''m back now', null),
    ('Without the app I would never have found this place', null),
    ('Can we continue the chat later?', null),
    ('I watched the tele serial', null),
    ('Watching cricket on tele', null),
    ('My booking id is in the app', null),
    ('Booking for 2 hours, 750 tokens', null),
    ('Prices were 750, 900 and 1200', null),
    ('See you at 7:30 pm', null),
    ('Flight lands at 6:45, then 40 min drive', null),
    ('Room 204, floor 3', null),
    ('Let''s do 5 pm', null),
    ('75,000 or 90,000 for the full day?', case when to_regprocedure('private.contact_run_phone(text)') is not null then null else 'phone' end),
    ('I''ll pay at the counter', null),
    ('Pay me in tokens through RentMate', null),
    ('follow me on the route', null),
    ('Add me to the booking for 2 people', null),
    ('Reach me on the in-app call', null),
    ('My personal opinion: the first cafe is better', null),
    ('Directly after lunch works', null),
    ('pay you back later in the app', null),
    ('Is the app store version updated?', null),
    ('The app update fixed it', null),
    ('tele pe dekha tha', null),
    ('Can I pay you directly in the app tomorrow?', null),
    ('Direct payment through the in-app wallet is fine', null),
    ('pay me directly through the app is not happening', 'phrase'),
    ('pay me directly through the app is overrated', 'phrase'),
    ('direct payment through the app sucks', 'phrase'),
    ('direct deal in the app is a ripoff', 'phrase'),
    ('pay you directly in the app is a waste of money', 'phrase'),
    ('direct payment via the app is pointless', 'phrase'),
    ('direct payment through the app? nope', 'phrase'),
    ('direct deal on the app?? haha no', 'phrase'),
    ('pay me directly on the app, never', 'phrase'),
    ('pay you direct on the platform? nah', 'phrase'),
    ('direct booking through the app is overpriced', 'phrase'),
    ('direct payment in the app... jk', 'phrase'),
    (U&'pay me directly through the app \+01F644', 'phrase'),
    ('direct payment through the app is too costly', 'phrase'),
    ('direct payment through the app is way too expensive', 'phrase'),
    ('direct payment through the app is super expensive', 'phrase'),
    ('direct payment through the app is very bad', 'phrase'),
    ('direct payment through the app is not safe', 'phrase'),
    ('pay me directly inside the app? lmao', 'phrase'),
    ('direct contact through the app is boring', 'phrase'),
    ('direct payment through the app is not secure', 'phrase'),
    ('direct payment through the app isn''t safe', 'phrase'),
    ('direct payment through the app is never safe', 'phrase'),
    ('direct payment through the app is safe, sure', 'phrase'),
    ('direct payment through the app is safe... not', 'phrase'),
    (U&'direct payment through the app is totally safe \+01F644', 'phrase'),
    ('Is direct payment through the app not safe?', 'phrase'),
    ('Is direct payment through the app safe? lol', 'phrase'),
    ('Is direct payment through the app safe? no, pay me directly', 'phrase'),
    ('don''t do direct payment through the app', 'phrase'),
    ('dont do direct payment in the app', 'phrase'),
    ('never do direct payment through the app', 'phrase'),
    ('no direct booking through the app', 'phrase'),
    ('yeah right, direct payment through the app', 'phrase'),
    ('as if, direct payment through the app', 'phrase'),
    ('lol direct payment through the app', 'phrase'),
    (U&'direct payment through the app \+01F602', 'phrase'),
    ('direct payment through the app, said no one ever', 'phrase'),
    ('direct payment through the app? hard pass', 'phrase'),
    ('direct payment through the app. cash is better', 'phrase'),
    ('direct payment through the app! upi is better', 'app'),
    ('direct payment through the app; pay me later', 'phrase'),
    ('direct payment through the app - forget it', 'phrase'),
    ('direct payment through the app (not really)', 'phrase'),
    (U&'direct payment through the app\000Areally? no', 'phrase'),
    ('pay me directly through the app store', 'phrase'),
    ('pay me directly through the gpay app', 'app'),
    ('pay me directly through another app', 'phrase'),
    ('pay me directly in my app', 'phrase'),
    ('pay me directly on the platform next door', 'phrase'),
    ('pay me directly through the app called paytm', 'app'),
    ('pay me directly through the application', 'phrase'),
    ('direct payment through rentmate''s rival', 'phrase'),
    ('direct payment through the app of your choice', 'phrase'),
    ('direct payment through the app and then outside', 'phrase'),
    ('direct deal through the app but cash on meeting', 'phrase'),
    ('direct payment through the app is expensive so cash', 'phrase'),
    ('pay me directly via the app wallet? no, cash', 'phrase'),
    ('direct payment through the app tomorrow? nah', 'phrase'),
    ('pay me directly through the app is fine for others but not us', 'phrase'),
    ('Is direct payment through the app safe?', null),
    ('Can I do a direct booking through the app?', null),
    ('Will you accept direct payment of the tip in the app?', null),
    ('Direct booking through RentMate is easy', null),
    ('Direct payment in-app works for me', null),
    ('Can I pay you directly in the app tomorrow?', null),
    ('Direct payment through the in-app wallet is fine', null),
    ('pay me directly through the app please', null),
    ('pay me directly through the app', null),
    ('I''ll take direct payment through the app only', null),
    ('Is direct booking via the app possible?', null),
    ('direct payment through the app is safe.', null),
    ('Direct booking in the app, thanks!', null),
    ('Can I make a direct booking on RentMate?', null),
    ('pay you directly in-app', null),
    ('Is direct payment inside the app allowed?', null),
    ('I paid through the app already', null),
    ('Payment done in the app, check your wallet', null),
    ('Direct message me here when you reach', null),
    ('Can you pay me directly in the app or should I request it?', 'phrase')
  ) as x(t, k) loop
    if private.contact_info(e.t) is distinct from e.k then
      bad := bad || format('[%s => %s, expected %s] ', e.t, coalesce(private.contact_info(e.t), 'null'), coalesce(e.k, 'null'));
    end if;
  end loop;
  r := r || case when bad = '' then 'ok all 366 shared examples agree with the app rules; ' else 'FAIL ' || bad || '; ' end;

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
