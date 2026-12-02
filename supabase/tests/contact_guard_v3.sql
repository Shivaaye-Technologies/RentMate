-- Contact-detail guard version 3 (migration 20261202100000). Always rolls back. Every result must start with "ok".
-- The examples are CONTACT_EXAMPLES, CONTACT_EXAMPLES_V2 and CONTACT_EXAMPLES_V3 from apps/web/src/contactGuard.ts (the web
-- test checks that every one is here), so the database and the apps agree.
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  m uuid;
  r text := ''; bad text := ''; e record; dt text;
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
    ('मेरा नंबर लो', 'phrase'),
    ('Let''s meet at Cafe Good Luck, FC Road at 5:30', null),
    ('Booking on 28-11-2026 18:30 for 2 hours', null),
    ('I paid 1000 tokens for 2 sessions', null),
    ('Sector 62, Noida 201301', null),
    ('I love instant noodles and hiking', null),
    ('One day I want to visit two cities', null),
    ('Price is 120 tokens per hour', null),
    ('', null),
    ('मेरा ९८७६५४३२१० है', 'phone'),
    ('call ９８７６５４３２１０', 'phone'),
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
    ('DM ＠asha_k', 'handle'),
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
    ('अपना नम्बर भेजो', 'phrase'),
    ('व्हाट्सएप पर बात करो', 'phrase'),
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
    ('9876, 543210', 'phone')
  ) as x(t, k) loop
    if private.contact_info(e.t) is distinct from e.k then
      bad := bad || format('[%s => %s, expected %s] ', e.t, coalesce(private.contact_info(e.t), 'null'), coalesce(e.k, 'null'));
    end if;
  end loop;
  r := r || case when bad = '' then 'ok all 89 shared examples agree with the app rules; ' else 'FAIL ' || bad || '; ' end;
  r := r || case when private.contact_info('Software engineer at Yahoo', false) is null
                  and private.contact_info('Engineer at Paytm', false) is null
                  and private.contact_info('asha_k at gmail', false) = 'email'
                  and private.contact_info('Call 9876543210', false) = 'phone'
                 then 'ok job titles may name mail providers as employers but not addresses; ' else 'FAIL job mode; ' end;

  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@contact3.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[a, b]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[a, b]) u;
  insert into public.likes (liker_id, liked_id) values (a, b), (b, a);
  select id into m from public.matches where (user_a = a and user_b = b) or (user_a = b and user_b = a);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  insert into public.messages (match_id, sender_id, body) values (m, a, 'Meet me at Starbucks. In 10 minutes');
  insert into public.messages (match_id, sender_id, body) values (m, a, 'I interned at Outlook, now packages 750, 900, 1200 tokens');
  insert into public.messages (match_id, sender_id, body) values (m, a, 'Love that polka dot co-ord set');
  r := r || 'ok ordinary sentences, employers and price lists send in chat; ';
  begin
    insert into public.messages (match_id, sender_id, body) values (m, a, 'mail me: asha_k at gmail');
    r := r || 'FAIL username at provider sent in chat; ';
  exception when check_violation then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'contact:email' then 'ok a username at a mail provider is still refused; ' else 'FAIL chat detail ' || dt || '; ' end;
  end;
  begin
    insert into public.messages (match_id, sender_id, body) values (m, a, 'ping 98765, 43210');
    r := r || 'FAIL comma-split number sent in chat; ';
  exception when check_violation then r := r || 'ok comma-split numbers are still refused; ';
  end;
  update public.profiles set job = 'Software engineer at Yahoo' where id = a;
  r := r || 'ok a mail provider can be named as the employer in a job title; ';
  begin
    update public.profiles set job = 'Engineer, asha92 at yahoo' where id = a;
    r := r || 'FAIL address in job title; ';
  exception when check_violation then r := r || 'ok an address in a job title is still refused; ';
  end;
  reset role;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
