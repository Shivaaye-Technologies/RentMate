-- Contact-detail guard (migration 20261128090000). Always rolls back. Every result must start with "ok".
-- The examples below are generated from CONTACT_EXAMPLES in apps/web/src/contactGuard.ts (the web test checks that
-- they match), so the database and the apps refuse exactly the same things.
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  m uuid;
  r text := ''; bad text := ''; n bigint; e record;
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
    ('', null)
  ) as x(t, k) loop
    if private.contact_info(e.t) is distinct from e.k then
      bad := bad || format('[%s => %s, expected %s] ', e.t, coalesce(private.contact_info(e.t), 'null'), coalesce(e.k, 'null'));
    end if;
  end loop;
  r := r || case when bad = '' then 'ok all shared examples agree with the app rules; ' else 'FAIL ' || bad || '; ' end;
  r := r || case when private.contact_info('Engineer at Paytm', false) is null and private.contact_info('Call 9876543210', false) = 'phone'
                 then 'ok job titles may name employers but not numbers; ' else 'FAIL job mode; ' end;

  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@contact.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[a, b]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[a, b]) u;
  insert into public.likes (liker_id, liked_id) values (a, b), (b, a);
  select id into m from public.matches where (user_a = a and user_b = b) or (user_a = b and user_b = a);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  begin
    insert into public.messages (match_id, sender_id, body) values (m, a, 'whatsapp me on 98765 43210');
    r := r || 'FAIL number sent in chat; ';
  exception when check_violation then r := r || 'ok phone numbers are refused in chat; ';
  end;
  begin
    insert into public.messages (match_id, sender_id, body) values (m, a, 'add me on insta');
    r := r || 'FAIL app name sent; ';
  exception when check_violation then r := r || 'ok outside apps are refused in chat; ';
  end;
  insert into public.messages (match_id, sender_id, body) values (m, a, 'Coffee at 5:30 near Hauz Khas?');
  select count(*) into n from public.messages where match_id = m;
  r := r || case when n = 1 then 'ok normal messages still send; ' else 'FAIL normal message; ' end;
  begin
    update public.profiles set bio = 'Text me asha@okaxis' where id = a;
    r := r || 'FAIL UPI in bio; ';
  exception when check_violation then r := r || 'ok UPI IDs are refused in profiles; ';
  end;
  update public.profiles set job = 'Product manager at PhonePe' where id = a;
  r := r || 'ok employers can be named in the job title; ';
  begin
    update public.profiles set job = 'DM @asha_pm' where id = a;
    r := r || 'FAIL handle in job; ';
  exception when check_violation then r := r || 'ok handles are refused in job titles; ';
  end;
  reset role;
  -- A row written before this rule (simulated as the owner) must not block unrelated edits.
  alter table public.profiles disable trigger reject_contact_info;
  update public.profiles set bio = 'old bio with 9876543210' where id = b;
  alter table public.profiles enable trigger reject_contact_info;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  update public.profiles set looking_for = 'relationship' where id = b;
  r := r || 'ok older rows do not block unrelated edits; ';
  begin
    update public.profiles set bio = 'new bio, call 9876543210' where id = b;
    r := r || 'FAIL changed bio with number; ';
  exception when check_violation then r := r || 'ok changing the text re-checks it; ';
  end;
  reset role;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
