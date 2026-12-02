-- Booking meeting places (migrations 20261201100000 and 20261201110000). Always rolls back. Every result must start with "ok".
do $$
declare
  adm uuid := gen_random_uuid();
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  sec text := 'Pl4Ce5Xr8Lt2Vp7Wz1Kn5Bs9Hd3Jf6Gc0Ya8Ue2Ti7Ro4Wl1Pq8Nv5Kb3Mc6Vx0A';
  jobs text := 'Jb9Xr8Lt2Vp7Wz1Kn5Bs9Hd3Jf6Gc0Ya8Ue2Ti7Ro4Wl1Pq8Nv5Kb3Mc6Vx0Az2';
  r text := ''; n bigint; t text; base timestamptz; svc uuid; b1 uuid; p1 uuid; p2 uuid; p3 uuid;
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@place.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[adm, cm, mb, stranger]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[adm, cm, mb, stranger]) u;
  insert into private.user_roles (user_id, role) values (adm, 'admin');
  update public.profiles set is_tester = true where id in (cm, mb);
  perform private.set_integration_secret('places', sec);
  perform private.set_integration_secret('booking_jobs', jobs);
  base := (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 9 hours') at time zone 'Asia/Kolkata';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Friendly city guide', 'Delhi', 'Hauz Khas');
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'Identity and age checked');
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(mb, 1000, 'place-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;

  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, base, 60, 'To be chosen', '', 'place-b1-00001');

  -- ===== Writers =====
  begin
    perform public.booking_propose_place('wrong-secret-wrong-secret-wrong-secret-00', b1, 'google_place', 'ChIJplace1',
      'Blue Tokai Coffee', 'Hauz Khas Village, New Delhi', 28.554, 77.194, 'cafe');
    r := r || 'FAIL proposal without the places secret; ';
  exception when insufficient_privilege then r := r || 'ok browsers cannot write places without the API secret; ';
  end;
  begin
    update public.bookings set meeting_lat = 1, meeting_lng = 1 where id = b1;
    r := r || 'FAIL member updated coordinates directly; ';
  exception when insufficient_privilege then r := r || 'ok members cannot write booking coordinates; ';
  end;
  begin
    insert into public.booking_place_proposals (booking_id, proposed_by, kind, name, address)
      values (b1, mb, 'custom', 'Park', 'Lodhi Garden');
    r := r || 'FAIL direct proposal insert; ';
  exception when insufficient_privilege then r := r || 'ok proposals are written only by the function; ';
  end;
  begin
    perform public.booking_propose_place(sec, b1, 'custom', null, 'Lodhi Garden gate 1', 'Lodhi Road, New Delhi',
      28.59, 77.22, null);
    r := r || 'FAIL custom place with coordinates; ';
  exception when invalid_parameter_value then r := r || 'ok typed places never carry coordinates; ';
  end;
  begin
    perform public.booking_propose_place(sec, b1, 'custom', null, 'Call me 9876543210', 'Saket', null, null, null);
    r := r || 'FAIL contact details in place name; ';
  exception when check_violation then r := r || 'ok contact details refused in place names; ';
  end;

  -- ===== Member sets the place on a pending booking: applied at once =====
  p1 := public.booking_propose_place(sec, b1, 'google_place', 'ChIJplace1', 'Blue Tokai Coffee',
    'Hauz Khas Village, New Delhi', 28.5541234, 77.1945678, 'cafe');
  reset role;
  select meeting_place_name || '|' || meeting_lat || '|' || meeting_point || '|' || (meeting_place_confirmed_at is null)
    into t from public.bookings where id = b1;
  r := r || case when t = 'Blue Tokai Coffee|28.554123|Blue Tokai Coffee, Hauz Khas Village, New Delhi|true'
    then 'ok member''s place applied to the pending booking, not yet confirmed; ' else 'FAIL applied ' || coalesce(t, 'null') || '; ' end;
  select count(*) into n from public.notifications where user_id = cm and kind = 'booking_place'
    and body not like '%Hauz%';
  r := r || case when n = 1 then 'ok companion notified without the address; ' else 'FAIL notices ' || n || '; ' end;

  -- ===== Strangers see nothing =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  select count(*) into n from public.booking_place_proposals where booking_id = b1;
  r := r || case when n = 0 then 'ok strangers cannot see proposals; ' else 'FAIL stranger sees ' || n || '; ' end;
  begin
    perform public.booking_propose_place(sec, b1, 'google_place', 'ChIJx', 'Elsewhere', 'Delhi', 28.6, 77.2, 'cafe');
    r := r || 'FAIL stranger proposed; ';
  exception when insufficient_privilege then r := r || 'ok strangers cannot propose places; ';
  end;

  -- ===== Companion suggests a change, member rejects; then accepts the booking: original confirmed =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  p2 := public.booking_propose_place(sec, b1, 'google_place', 'ChIJplace2', 'Select Citywalk',
    'Saket District Centre, New Delhi', 28.5286, 77.2193, 'shopping_mall');
  begin
    perform public.booking_answer_place(p2, 'accept');
    r := r || 'FAIL proposer accepted own suggestion; ';
  exception when insufficient_privilege then r := r || 'ok nobody accepts their own suggestion; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  t := public.booking_answer_place(p2, 'reject');
  r := r || case when t = 'rejected' then 'ok member declined the change; ' else 'FAIL reject ' || t || '; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  perform public.booking_respond(b1, 'accept', null);
  reset role;
  select meeting_place_name || '|' || (meeting_place_confirmed_at is not null) into t from public.bookings where id = b1;
  r := r || case when t = 'Blue Tokai Coffee|true' then 'ok accepting the booking confirms the original place; '
    else 'FAIL confirm ' || coalesce(t, 'null') || '; ' end;

  -- ===== After acceptance, a member change waits for the companion =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  p3 := public.booking_propose_place(sec, b1, 'custom', null, 'Lodhi Garden, Gate 1', 'Lodhi Road, New Delhi',
    null, null, null);
  begin
    perform public.booking_propose_place(sec, b1, 'custom', null, 'Another place', 'Delhi', null, null, null);
    select count(*) into n from public.booking_place_proposals where booking_id = b1 and status = 'pending';
    r := r || case when n = 1 then 'ok a newer suggestion replaces the member''s own pending one; ' else 'FAIL pending ' || n || '; ' end;
  end;
  select id into p3 from public.booking_place_proposals where booking_id = b1 and status = 'pending';
  reset role;
  select meeting_place_name into t from public.bookings where id = b1;
  r := r || case when t = 'Blue Tokai Coffee' then 'ok confirmed place unchanged until accepted; ' else 'FAIL changed early ' || t || '; ' end;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  t := public.booking_answer_place(p3, 'accept');
  reset role;
  select meeting_place_kind || '|' || meeting_place_name || '|' || (meeting_lat is null) || '|'
    || (meeting_place_confirmed_at is not null) into t from public.bookings where id = b1;
  r := r || case when t = 'custom|Another place|true|true' then 'ok accepted change applied and confirmed for both; '
    else 'FAIL change ' || coalesce(t, 'null') || '; ' end;
  select string_agg(action, ',' order by id) into t from public.booking_place_events where booking_id = b1;
  r := r || case when t = 'set,proposed,rejected,confirmed,proposed,proposed,accepted'
    then 'ok every decision is in the history; ' else 'FAIL history ' || coalesce(t, 'null') || '; ' end;
  select count(*) into n from public.booking_messages where booking_id = b1 and kind = 'system' and body like '%place%';
  r := r || case when n >= 4 then 'ok both participants see each change in the booking chat; ' else 'FAIL chat ' || n || '; ' end;

  -- ===== History is append-only =====
  set local role authenticated;
  begin
    update public.booking_place_events set place_name = 'x' where booking_id = b1;
    r := r || 'FAIL history edited; ';
  exception when insufficient_privilege then r := r || 'ok history cannot be edited; ';
  end;
  reset role;
  begin
    delete from public.booking_place_events where booking_id = b1;
    r := r || 'FAIL history deleted; ';
  exception when insufficient_privilege then r := r || 'ok history cannot be deleted even by the owner role; ';
  end;

  -- ===== No changes after the start =====
  update public.bookings set starts_at = now() - interval '5 minutes', ends_at = now() + interval '55 minutes' where id = b1;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.booking_propose_place(sec, b1, 'custom', null, 'Late change', 'Delhi', null, null, null);
    r := r || 'FAIL changed after start; ';
  exception when raise_exception then r := r || 'ok the place is fixed once the booking starts; ';
  end;

  -- ===== Coordinates purged 30 days after Google returned them (not after the booking) =====
  reset role;
  update public.bookings set meeting_place_kind = 'google_place', meeting_place_id = 'ChIJplace1',
    meeting_lat = 28.55, meeting_lng = 77.19, meeting_coords_cached_at = now() - interval '31 days',
    starts_at = now() + interval '20 days', ends_at = now() + interval '20 days 1 hour' where id = b1;
  update public.booking_place_proposals set created_at = now() - interval '31 days' where booking_id = b1;
  select count(*) into n from public.booking_place_proposals where booking_id = b1 and lat is not null;
  r := r || case when n >= 1 then 'ok fixture has cached proposal coordinates; ' else 'FAIL fixture; ' end;
  set local role anon;
  n := public.booking_jobs_purge_place_coordinates(jobs);
  reset role;
  select (meeting_lat is null) || '|' || meeting_place_id into t from public.bookings where id = b1;
  r := r || case when n >= 2 and t = 'true|ChIJplace1'
    then 'ok coordinates cleared 30 days after caching even for a future booking, place ID kept; '
    else 'FAIL purge ' || n || ' ' || coalesce(t, 'null') || '; ' end;
  select count(*) into n from public.booking_place_proposals where booking_id = b1 and lat is not null;
  r := r || case when n = 0 then 'ok proposal coordinates cleared too; ' else 'FAIL proposals keep ' || n || '; ' end;
  update public.bookings set meeting_lat = 28.55, meeting_lng = 77.19, meeting_coords_cached_at = now() - interval '29 days'
    where id = b1;
  set local role anon;
  n := public.booking_jobs_purge_place_coordinates(jobs);
  reset role;
  select count(*) into n from public.bookings where id = b1 and meeting_lat is not null;
  r := r || case when n = 1 then 'ok coordinates younger than 30 days are kept; ' else 'FAIL purged too early; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
