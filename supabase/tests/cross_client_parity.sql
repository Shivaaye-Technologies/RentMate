-- Website and Android are one platform: both clients write and read the same rows through the same RPCs and RLS.
-- Each step below writes the way one client does and reads the way the other does (apps/web/src/shared/profileData.ts,
-- apps/web/src/market/marketData.ts, apps/mobile/app/(app)/edit-profile.tsx, companion-profile.tsx, booking/*).
-- Always rolls back. Every result must start with "ok".
do $$
declare
  adm uuid := gen_random_uuid();
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  minor uuid := gen_random_uuid();
  r text := ''; n bigint; t text; base timestamptz; svc uuid; b1 uuid; b2 uuid;
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@parity.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[adm, cm, mb, stranger, minor]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[adm, cm, stranger]) u;
  insert into private.user_roles (user_id, role) values (adm, 'admin');
  base := (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '6 days 11 hours') at time zone 'Asia/Kolkata';

  set local role authenticated;

  -- ===== 1. Profile created on the website (create_my_profile) is what Android reads (get_my_profile) =====
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  perform public.create_my_profile(jsonb_build_object('id', mb, 'display_name', 'Asha', 'age', 27,
    'looking_for', 'friendship', 'age_min', 21, 'age_max', 40, 'city', 'Delhi', 'bio', 'Coffee and books'));
  select display_name || '|' || city || '|' || bio into t from public.get_my_profile();
  r := r || case when t = 'Asha|Delhi|Coffee and books' then 'ok web-created profile is what Android reads; '
    else 'FAIL profile read ' || coalesce(t, 'null') || '; ' end;

  -- ===== 2. Profile edited on Android (profiles update under RLS) is what the website reads =====
  update public.profiles set bio = 'Museums and long walks', city = 'Gurugram' where id = mb;
  select bio || '|' || city into t from public.get_my_profile();
  r := r || case when t = 'Museums and long walks|Gurugram' then 'ok Android profile edit is what the web reads; '
    else 'FAIL profile edit ' || coalesce(t, 'null') || '; ' end;
  -- Ownership: nobody edits someone else's profile.
  update public.profiles set bio = 'hijacked' where id = cm;
  reset role;
  select count(*) into n from public.profiles where id = cm and bio = 'hijacked';
  r := r || case when n = 0 then 'ok a member cannot edit another profile; ' else 'FAIL cross-profile edit; ' end;
  update public.profiles set is_tester = true where id in (cm, mb);
  set local role authenticated;

  -- Eligibility: an under-18 profile is refused whichever client sends it.
  perform set_config('request.jwt.claims', json_build_object('sub', minor, 'role', 'authenticated')::text, true);
  begin
    perform public.create_my_profile(jsonb_build_object('id', minor, 'display_name', 'Kid', 'age', 17,
      'looking_for', 'friendship', 'age_min', 18, 'age_max', 30));
    r := r || 'FAIL under-18 profile created; ';
  exception when others then r := r || 'ok under-18 profiles are refused; ';
  end;

  -- ===== 3. Companion profile written on Android (companion-profile.tsx) appears in web discovery =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, about, city, area, languages, interests)
    values (cm, 'Friendly city guide', 'Walks and cafes', 'Delhi', 'Hauz Khas', array['hindi', 'english'], array['museums']);
  insert into public.companion_services (companion_id, category, title, description, pricing, price_inr, price_tokens,
                                         min_minutes, max_minutes, active)
    values (cm, 'coffee', 'Coffee and conversation', 'Public cafes only', 'hourly', 900, 120, 60, 180, true)
    returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select count(*) into n from public.companions_search('delhi');
  r := r || case when n = 0 then 'ok unreviewed companions are not discoverable on either client; '
    else 'FAIL pending companion listed; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'Identity and age checked');
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(mb, 1000, 'parity-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select headline into t from public.companions_search('delhi', 'coffee') where user_id = cm;
  r := r || case when t = 'Friendly city guide' then 'ok approved Android companion appears in web search; '
    else 'FAIL search ' || coalesce(t, 'null') || '; ' end;

  -- ===== 4. Companion edits on the website (CompanionDashboard) are what Android shows =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  update public.companion_profiles set headline = 'Old Delhi food walks' where user_id = cm;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select headline into t from public.companions_search('delhi') where user_id = cm;
  r := r || case when t = 'Old Delhi food walks' then 'ok web companion edit is what Android search shows; '
    else 'FAIL companion edit ' || coalesce(t, 'null') || '; ' end;
  -- A member cannot edit someone else's companion listing.
  update public.companion_profiles set headline = 'hijacked' where user_id = cm;
  update public.companion_services set price_inr = 1 where id = svc;
  reset role;
  select count(*) into n from public.companion_profiles where user_id = cm and headline = 'hijacked';
  select n + count(*) into n from public.companion_services where id = svc and price_inr = 1;
  r := r || case when n = 0 then 'ok members cannot edit a companion''s listing or prices; ' else 'FAIL listing edited; ' end;
  set local role authenticated;

  -- ===== 5/6. A booking made on one client is visible, with the shared columns, on the other =====
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, base, 60, 'Blue Tokai, Hauz Khas', '', 'parity-b1-000001');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  select status || '|' || meeting_point || '|' || (meeting_place_confirmed_at is null) into t
    from public.bookings where id = b1;
  r := r || case when t = 'requested|Blue Tokai, Hauz Khas|true' then 'ok companion sees the member''s booking; '
    else 'FAIL companion view ' || coalesce(t, 'null') || '; ' end;
  select hold_status into t from public.my_booking_tokens(b1);
  r := r || case when t = 'held' then 'ok both sides see the same token hold; ' else 'FAIL hold ' || coalesce(t, 'null') || '; ' end;

  -- ===== 7. Status changes are the same everywhere =====
  perform public.booking_respond(b1, 'accept', null);
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select status into t from public.bookings where id = b1;
  r := r || case when t = 'accepted' then 'ok accept on one client is accepted on the other; '
    else 'FAIL status ' || coalesce(t, 'null') || '; ' end;
  -- Chat written on one client is read on the other.
  insert into public.booking_messages (booking_id, body) values (b1, 'See you at the entrance');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  select count(*) into n from public.booking_messages where booking_id = b1 and body = 'See you at the entrance'
    and sender_id = mb;
  r := r || case when n = 1 then 'ok booking chat is shared between clients; ' else 'FAIL chat ' || n || '; ' end;

  -- ===== 8. Privacy and ownership =====
  perform set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  select count(*) into n from public.bookings where id = b1;
  select n + count(*) into n from public.booking_messages where booking_id = b1;
  r := r || case when n = 0 then 'ok strangers see neither the booking nor its chat; ' else 'FAIL stranger saw ' || n || '; ' end;
  begin
    perform public.booking_respond(b1, 'reject', null);
    r := r || 'FAIL stranger responded to a booking; ';
  exception when others then r := r || 'ok only the companion can respond; ';
  end;
  begin
    perform public.booking_cancel(b1, 'not mine');
    reset role;
    select status into t from public.bookings where id = b1;
    set local role authenticated;
    r := r || case when t = 'accepted' then 'ok a stranger cannot cancel someone else''s booking; '
      else 'FAIL stranger cancelled: ' || t || '; ' end;
  exception when others then r := r || 'ok a stranger cannot cancel someone else''s booking; ';
  end;

  -- Blocking from either client stops discovery, new bookings and chat.
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.blocks (blocker_id, blocked_id) values (mb, cm);
  select count(*) into n from public.companions_search('delhi') where user_id = cm;
  r := r || case when n = 0 then 'ok a blocked companion disappears from search; ' else 'FAIL blocked companion listed; ' end;
  begin
    b2 := public.booking_request_with_tokens(svc, base + interval '1 day', 60, 'Cafe', '', 'parity-b2-000001');
    r := r || 'FAIL booking a blocked companion; ';
  exception when others then r := r || 'ok a blocked pair cannot book; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  begin
    insert into public.booking_messages (booking_id, body) values (b1, 'hello?');
    r := r || 'FAIL chat after block; ';
  exception when insufficient_privilege then r := r || 'ok a blocked pair cannot chat; ';
  end;
  begin
    insert into public.blocks (blocker_id, blocked_id) values (mb, stranger);
    r := r || 'FAIL block written for someone else; ';
  exception when insufficient_privilege then r := r || 'ok nobody can block on another person''s behalf; ';
  end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
