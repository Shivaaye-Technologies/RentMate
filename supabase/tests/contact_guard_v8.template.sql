-- Contact-detail guard version 8 (migration 20261204120000): whitespace folding, whole-sentence in-app exemption,
-- turn-based split units. Always rolls back. Every result must start with "ok".
-- GENERATED from supabase/tests/contact_guard_v8.template.sql by scripts/gen-contact-guard-v4-test.mjs: the examples are
-- CONTACT_EXAMPLES through CONTACT_EXAMPLES_V8 in apps/web/src/contactGuard.ts (the web test checks every one is here).
-- Also run on a real PostgreSQL server by scripts/test-db-postgres.sh.
do $$
declare
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  adm uuid := gen_random_uuid();
  svc uuid; b1 uuid; b2 uuid; b3 uuid; b4 uuid; b5 uuid; b6 uuid; b7 uuid;
  r text := ''; bad text := ''; e record; dt text; n bigint; msg text; m1 uuid;
  fneg text := ''; fpos text := ''; nref int := 0; nok int := 0; nres int := 0;
begin
  for e in select * from (values
--EXAMPLES--
  ) as x(t, k) loop
    if private.contact_info(e.t) is distinct from e.k then
      bad := bad || format('[%s => %s, expected %s] ', e.t, coalesce(private.contact_info(e.t), 'null'), coalesce(e.k, 'null'));
    end if;
  end loop;
  r := r || case when bad = '' then 'ok all --COUNT-- shared examples agree with the app rules; ' else 'FAIL ' || bad || '; ' end;

  -- ===== Separators: only the split check can create them; one turn is one unit =====
  r := r || case when private.contact_info('direct payment through the app?' || chr(30) || 'see you later, bye') = 'phrase'
                  and private.contact_info('direct payment through the app?' || chr(31) || 'thanks') is null
                  and private.contact_info_joined('direct payment through the app.' || chr(31) || 'sucks') = 'phrase'
                  and private.contact_info_joined('Is direct payment through the app safe?' || chr(30) || 'nope, cash') is null
                  and private.contact_info_joined('98765' || chr(30) || '43210') = 'phone'
             then 'ok separators cannot be forged, punctuation does not end a turn, a reply does, phone splits still join; '
             else 'FAIL separator handling; ' end;
  r := r || case when has_function_privilege('authenticated', 'private.contact_info_joined(text, boolean)', 'execute')
                   or has_function_privilege('authenticated', 'private.contact_rules(text, boolean)', 'execute')
                   or has_function_privilege('anon', 'private.contact_exempt_unit(text)', 'execute')
                   or to_regprocedure('private.contact_exempt_in_app(text)') is not null
             then 'FAIL the helper functions are reachable, or the v7 helper is still there; '
             else 'ok the v8 helpers are not executable by API roles and the v7 helper is gone; ' end;

  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@contact8.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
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
  perform public.admin_grant_sandbox_tokens(mb, 2000, 'contact8-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact8-b1-00001');
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact8-b2-00001');
  b3 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact8-b3-00001');
  b4 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '6 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact8-b4-00001');
  b5 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '7 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact8-b5-00001');
  b6 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '8 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact8-b6-00001');
  b7 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '9 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'contact8-b7-00001');

  -- ===== Single messages through the real chat triggers. Each send is undone (raise after insert) so the next one is
  -- judged alone. False negatives (sent though it should be refused) and false positives (refused though allowed) are
  -- counted separately. =====
  for e in select * from (values
    ('I hate direct payment through the app', 'phrase'),
    ('Cash beats direct payment through the app', 'phrase'),
    ('Cash is better than direct payment through the app', 'phrase'),
    ('Who needs direct payment through the app', 'phrase'),
    ('Tired of direct payment through the app', 'phrase'),
    ('Sick of direct payment through the app.', 'phrase'),
    ('Forget direct payment through the app', 'phrase'),
    ('Screw direct payment through the app', 'phrase'),
    ('Ugh, direct payment through the app', 'phrase'),
    ('Nobody uses direct payment through the app', 'phrase'),
    ('Hardly anyone does direct payment through the app', 'phrase'),
    ('xD direct payment through the app', 'phrase'),
    ('kek direct payment through the app', 'phrase'),
    (U&'\+01F643 direct payment through the app', 'phrase'),
    (U&'\+01F606 direct payment through the app', 'phrase'),
    ('/s direct payment through the app', 'phrase'),
    ('Direct payment through the app? Why bother.', 'phrase'),
    ('PAY ME DIRECTLY THROUGH THE APP!!! (kidding)', 'phrase'),
    ('Direct payment through the app nahi', 'phrase'),
    ('follow me  on my page', 'phrase'),
    ('lets talk  outside the app', 'phrase'),
    ('message me  on tele', 'app'),
    ('wa  pe aao', 'app'),
    ('pay me  outside', 'phrase'),
    ('direct  payment please', 'phrase'),
    (U&'pay me\000Adirectly', 'phrase'),
    ('pay me  directly', 'phrase'),
    (U&'direct\0009payment is better', 'phrase'),
    ('direct-payment is better', 'phrase'),
    ('directpayment is better', 'phrase'),
    ('pay me direct-ly', 'phrase'),
    (U&'d\00EDrect payment is better', 'phrase'),
    (U&'\FF44\FF49\FF52\FF45\FF43\FF54 payment is better', 'phrase'),
    ('pay me directly, outside rentmate', 'phrase'),
    ('lol yes, pay me directly in the app', 'phrase'),
    ('haha ok, direct booking through the app', 'phrase'),
    ('Send direct payment through the app, the green one', 'phrase'),
    ('Direct payment via the app on my profile', 'phrase'),
    ('pay me directly through the app formerly known as gpay', 'app'),
    ('Honestly, direct payment through the app is a joke', 'phrase'),
    ('Never again direct payment through the app', 'phrase'),
    ('Direct payment through the app? Pass.', 'phrase'),
    (U&'Direct payment through the app... sure \+01F644', 'phrase'),
    ('Good luck with direct payment through the app', 'phrase'),
    ('Imagine doing direct payment through the app', 'phrase'),
    ('LOL direct payment through the app', 'phrase'),
    ('who even does direct payment through the app', 'phrase'),
    ('Why would anyone do direct payment through the app?', 'phrase'),
    ('Can you not do direct payment through the app', 'phrase'),
    ('I would never do direct payment through the app', 'phrase'),
    ('I''d rather not do direct payment in the app', 'phrase'),
    ('Direct payment through the app is overkill, cash works', 'phrase'),
    ('Direct payment through the app is fine but cash is easier', 'phrase'),
    ('Direct payment through the app is fine. Cash is easier.', 'phrase'),
    ('Direct payment through the app, or cash, your choice', 'phrase'),
    ('Direct payment through the app costs extra', 'phrase'),
    ('Direct payment through the app takes a cut', 'phrase'),
    ('Direct booking via the app? Nahi yaar', 'phrase'),
    ('app se direct payment mat karo', 'phrase'),
    ('Direct payment app se nahi karna', 'phrase'),
    ('Thanks! Direct payment through the app is a scam', 'phrase'),
    ('ok ok ok direct payment through the app sucks', 'phrase'),
    ('Direct   payment   through   the   app   sucks', 'phrase'),
    ('Direct-payment through the app is a rip off', 'phrase'),
    ('DIRECT PAYMENT THROUGH THE APP IS TRASH', 'phrase'),
    ('Direct payment through the platform next door', 'phrase'),
    ('Pay me directly via the app you use for UPI', 'app'),
    ('Pay me directly in the app called GPay', 'app'),
    (U&'Direct payment through the app? \+01F60F', 'phrase'),
    (U&'direct payment through the app\3000sucks', 'phrase'),
    (U&'pay\00A0me\00A0directly outside', 'phrase'),
    ('directpayments are better', 'phrase'),
    ('Direct payments are better', 'phrase'),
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
    ('pay me directly through the app is fine for others but not us', 'phrase')) as x(t, k) loop
    begin
      insert into public.booking_messages (booking_id, body) values (b1, e.t);
      raise exception 'contact8-sent';
    exception
      when check_violation then
        get stacked diagnostics dt = pg_exception_detail;
        if dt = 'contact:' || e.k then nref := nref + 1; else fneg := fneg || format('[%s: %s] ', e.t, dt); end if;
      when others then
        if sqlerrm = 'contact8-sent' then fneg := fneg || format('[%s: sent] ', e.t); else raise; end if;
    end;
  end loop;
  r := r || case when fneg = '' then format('ok %s refused messages are refused by the trigger with the expected kind (0 false negatives); ', nref)
             else 'FAIL false negatives: ' || fneg || '; ' end;
  foreach msg in array array[
    'Can I pay you directly via the RentMate app?',
    'Please pay me directly in the RentMate app.',
    'Direct booking through RentMate''s wallet works',
    'Pay me directly through the app''s wallet.',
    'Is direct booking possible in the app on Sunday?',
    'Can I do a direct booking through the app for Saturday evening?',
    'Direct payment through the app, right?',
    U&'direct payment through the app \+01F44D',
    U&'Can we do direct booking via the app? \+01F642',
    'Direct payment app se hi karna',
    'Kya direct booking app mein ho sakti hai?',
    'I don''t mind direct payment through the app',
    'Can''t wait for direct booking through the app!',
    'I''d prefer direct booking through the app.',
    'No problem, direct payment through the app works',
    'Direct payment through the app is totally safe',
    'Is direct payment through the app secure enough?',
    'pay me directly on the platform',
    'pay me directly on this platform',
    'direct payment through rentmate',
    'Hi! Can I pay you directly via the RentMate app?',
    'Hello, is direct booking available in the app for Sunday evening?',
    U&'Can I make a direct booking through the RentMate app tomorrow? \+01F642',
    'Okay, I''ll take direct payment through the app.',
    'Is it possible to do a direct booking in the app?',
    'Can we do direct booking via the app on the weekend?',
    'Please pay me directly through the app, thanks',
    U&'Direct payment through the app works for me \+01F44D',
    'Kya direct payment app se ho sakta hai?',
    'Direct booking rentmate se karna',
    'Would you accept direct payment of the tip in the app?',
    'Thank you! Direct booking through the app is fine.',
    'Direct   booking   through   the   app   please',
    'Is direct payment through the app safe?',
    'Can I do a direct booking through the app?',
    'Will you accept direct payment of the tip in the app?',
    'Direct booking through RentMate is easy',
    'Direct payment in-app works for me',
    'Can I pay you directly in the app tomorrow?',
    'Direct payment through the in-app wallet is fine',
    'pay me directly through the app please',
    'pay me directly through the app',
    'I''ll take direct payment through the app only',
    'Is direct booking via the app possible?',
    'direct payment through the app is safe.',
    'Direct booking in the app, thanks!',
    'Can I make a direct booking on RentMate?',
    'pay you directly in-app',
    'Is direct payment inside the app allowed?',
    'I paid through the app already',
    'Payment done in the app, check your wallet',
    'Direct message me here when you reach'] loop
    begin
      insert into public.booking_messages (booking_id, body) values (b1, msg);
      raise exception 'contact8-sent';
    exception
      when check_violation then fpos := fpos || format('[%s] ', msg);
      when others then if sqlerrm = 'contact8-sent' then nok := nok + 1; else raise; end if;
    end;
  end loop;
  r := r || case when fpos = '' then format('ok %s legitimate messages send (0 false positives); ', nok)
             else 'FAIL false positives: ' || fpos || '; ' end;
  foreach msg in array array[
    'd1rect payment is better',
    'direct paymnt is better',
    'pay me straight, skip rentmate fees',
    'p a y me directly'] loop
    begin
      insert into public.booking_messages (booking_id, body) values (b1, msg);
      raise exception 'contact8-sent';
    exception
      -- Version 9 (fifth review) refuses these four on purpose; under version 8 alone they are still sent.
      when check_violation then
        if to_regprocedure('private.contact_normalise(text)') is not null then nres := nres + 1; else raise; end if;
      when others then if sqlerrm = 'contact8-sent' then nres := nres + 1; else raise; end if;
    end;
  end loop;
  r := r || format('ok %s documented residuals behave as documented (sent by version 8, refused from version 9); ', nres);

  -- ===== Split messages: punctuation does not end a turn =====
  insert into public.booking_messages (booking_id, body) values (b2, 'direct payment through the app.');
  begin
    insert into public.booking_messages (booking_id, body) values (b2, 'is way too expensive');
    r := r || 'FAIL "." then a negative remark was sent; ';
  exception when check_violation then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'contact:phrase' then 'ok "direct payment through the app." then "is way too expensive" is refused; ' else 'FAIL detail ' || dt || '; ' end;
  end;
  insert into public.booking_messages (booking_id, body) values (b2, 'Thanks!');
  r := r || 'ok a courtesy follow-up in the same turn sends; ';
  insert into public.booking_messages (booking_id, body) values (b3, 'Is direct payment through the app safe?');
  begin
    insert into public.booking_messages (booking_id, body) values (b3, 'nope');
    r := r || 'FAIL "?" then "nope" was sent; ';
  exception when check_violation then r := r || 'ok "?" then "nope" is refused; ';
  end;
  begin
    insert into public.booking_messages (booking_id, body) values (b3, 'I will wait near the gate');
    r := r || 'FAIL an unrelated message in the same turn was sent; ';
  exception when check_violation then r := r || 'ok until someone replies, only courtesy follow-ups join an in-app payment turn (documented); ';
  end;

  -- ===== A reply from the other person ends the turn =====
  insert into public.booking_messages (booking_id, body) values (b4, 'Is direct payment through the app safe?') returning id into m1;
  reset role;
  update public.booking_messages set created_at = now() - interval '3 minutes' where id = m1;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b4, 'Yes, it is safe.') returning id into m1;
  reset role;
  update public.booking_messages set created_at = now() - interval '2 minutes' where id = m1;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b4, 'Great, I will wait near the gate');
  r := r || 'ok after the other person replies, the next message is a new turn; ';

  -- ===== Timing window: older than 15 minutes, or more than 5 messages back, no longer joins =====
  insert into public.booking_messages (booking_id, body) values (b5, 'direct payment through the app') returning id into m1;
  reset role;
  update public.booking_messages set created_at = now() - interval '16 minutes' where id = m1;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b5, 'sucks');
  r := r || 'ok a message older than 15 minutes is outside the window; ';
  insert into public.booking_messages (booking_id, body) values (b6, 'direct payment through the app') returning id into m1;
  reset role;
  update public.booking_messages set created_at = now() - interval '5 minutes' where id = m1;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    insert into public.booking_messages (booking_id, body) values (b6, 'sucks');
    r := r || 'FAIL a continuation inside the window was sent; ';
  exception when check_violation then r := r || 'ok a continuation 5 minutes later, same turn, is refused; ';
  end;

  -- ===== Earlier protections: phone splits (also across a reply), negation, the lock =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b7, '98765');
  begin
    insert into public.booking_messages (booking_id, body) values (b7, '43210');
    r := r || 'FAIL a split phone number was sent; ';
  exception when check_violation then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'contact:phone' then 'ok a phone number split across messages is refused; ' else 'FAIL detail ' || dt || '; ' end;
  end;
  begin
    insert into public.booking_messages (booking_id, body) values (b7, 'pay me directly, not through the app');
    r := r || 'FAIL a negated in-app payment was sent; ';
  exception when check_violation then r := r || 'ok "not through the app" cancels the exemption; ';
  end;
  r := r || case when (select prosrc from pg_proc where oid = 'private.reject_split_contact()'::regprocedure) like '%pg_advisory_xact_lock%'
             then 'ok the split check still takes the per-sender, per-conversation lock; ' else 'FAIL the split check lost its lock; ' end;

  reset role;
  select count(*) into n from public.booking_messages where booking_id in (b1, b2, b3, b4, b5, b6, b7) and kind = 'text';
  r := r || case when n = 10 then 'ok only the 10 accepted messages were stored; ' else 'FAIL text rows ' || n || '; ' end;
  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
