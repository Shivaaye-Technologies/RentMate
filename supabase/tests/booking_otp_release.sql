-- OTP release and no-show refunds (migration 20261128100000). Always rolls back. Every result must start with "ok".
do $$
declare
  adm uuid := gen_random_uuid();
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  sec text := 'Ot9Xr8Lt2Vp7Wz1Kn5Bs9Hd3Jf6Gc0Ya8Ue2Ti7Ro4Wl1Pq8Nv5Kb3Mc6Vx0Az2';
  r text := ''; n bigint; t text; ok boolean; code text; bal bigint; bal0 bigint;
  base timestamptz; svc uuid; b1 uuid; b2 uuid; b3 uuid; b4 uuid; b5 uuid;
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@otp.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[adm, cm, mb]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[adm, cm, mb]) u;
  insert into private.user_roles (user_id, role) values (adm, 'admin');
  update public.profiles set is_tester = true where id in (cm, mb);
  perform private.set_integration_secret('booking_jobs', sec);
  base := (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 9 hours') at time zone 'Asia/Kolkata';

  select count(*) into n from public.booking_token_settings
   where id = 1 and release_on_checkin and no_show_refund and no_show_grace_minutes = 60;
  r := r || case when n = 1 then 'ok OTP release and no-show refunds are on by default (60 minutes); ' else 'FAIL defaults; ' end;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Friendly city guide', 'Bengaluru', 'Indiranagar');
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'Identity and age checked');
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(mb, 1000, 'otp-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;

  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select balance into bal0 from public.token_wallets where user_id = mb;
  b1 := public.booking_request_with_tokens(svc, base, 60, 'Third Wave Coffee, Indiranagar', '', 'otp-b1-00001');
  b2 := public.booking_request_with_tokens(svc, base + interval '2 hours', 60, 'Third Wave Coffee, Indiranagar', '', 'otp-b2-00001');
  b3 := public.booking_request_with_tokens(svc, base + interval '4 hours', 60, 'Third Wave Coffee, Indiranagar', '', 'otp-b3-00001');
  b4 := public.booking_request_with_tokens(svc, base + interval '6 hours', 60, 'Third Wave Coffee, Indiranagar', '', 'otp-b4-00001');
  b5 := public.booking_request_with_tokens(svc, base + interval '8 hours', 60, 'Third Wave Coffee, Indiranagar', '', 'otp-b5-00001');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  perform public.booking_respond(b1, 'accept', null);
  perform public.booking_respond(b2, 'accept', null);
  perform public.booking_respond(b3, 'accept', null);
  perform public.booking_respond(b4, 'accept', null);
  perform public.booking_respond(b5, 'accept', null);
  reset role;
  select balance into bal from public.token_wallets where user_id = mb;
  r := r || case when bal = bal0 - 600 then 'ok five bookings hold 600 tokens; ' else 'FAIL held ' || (bal0 - bal) || '; ' end;

  -- Laid end to end so the companion's slots never overlap:
  -- b4 (200-140 min ago): companion disputes -> frozen, not refunded.
  -- b5 (130-70 min ago): the window has closed -> no OTP, refunded.
  -- b2 (65-5 min ago): no OTP -> refunded.
  -- b1 (started 4 min ago): met, OTP entered -> released straight away.
  -- b3 (starts in an hour): not due yet -> untouched.
  update public.bookings set starts_at = now() - interval '200 minutes', ends_at = now() - interval '140 minutes' where id = b4;
  update public.bookings set starts_at = now() - interval '130 minutes', ends_at = now() - interval '70 minutes' where id = b5;
  update public.bookings set starts_at = now() - interval '65 minutes', ends_at = now() - interval '5 minutes' where id = b2;
  update public.bookings set starts_at = now() - interval '4 minutes', ends_at = now() + interval '56 minutes' where id = b1;
  update public.bookings set starts_at = now() + interval '60 minutes', ends_at = now() + interval '120 minutes' where id = b3;
  set local role authenticated;

  -- ===== OTP release =====
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  code := public.booking_checkin_code(b1);
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  ok := public.booking_check_in(b1, case when code = '000000' then '000001' else '000000' end);
  r := r || case when not ok then 'ok a wrong OTP releases nothing; ' else 'FAIL wrong OTP accepted; ' end;
  reset role;
  select status into t from public.bookings where id = b1;
  r := r || case when t = 'accepted' then 'ok booking still accepted after a wrong OTP; ' else 'FAIL status ' || t || '; ' end;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  ok := public.booking_check_in(b1, code);
  reset role;
  select b.status || '/' || h.status into t from public.bookings b join public.booking_token_holds h on h.booking_id = b.id where b.id = b1;
  r := r || case when ok and t = 'completed/settled' then 'ok the right OTP releases the tokens immediately; ' else 'FAIL after OTP ' || coalesce(t, 'null') || '; ' end;
  select count(*) into n from public.creator_booking_earnings where booking_id = b1;
  r := r || case when n = 1 then 'ok companion pending earnings recorded once; ' else 'FAIL earnings rows ' || n || '; ' end;
  select count(*) into n from public.platform_commission_entries where booking_id = b1;
  r := r || case when n = 1 then 'ok platform commission recorded once; ' else 'FAIL commission rows ' || n || '; ' end;
  select count(*) into n from public.notifications where booking_id = b1 and user_id = cm and kind = 'booking_completed';
  r := r || case when n = 1 then 'ok the companion is told the tokens were released; ' else 'FAIL companion notices ' || n || '; ' end;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  ok := public.booking_check_in(b1, code);
  r := r || case when ok then 'ok repeating the OTP is a no-op; ' else 'FAIL repeat OTP; ' end;
  reset role;
  select count(*) into n from public.creator_booking_earnings where booking_id = b1;
  r := r || case when n = 1 then 'ok no double release; ' else 'FAIL double release ' || n || '; ' end;

  -- ===== Window =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.booking_checkin_code(b5);
    r := r || 'FAIL OTP issued after the window; ';
  exception when raise_exception then r := r || 'ok no OTP after the no-show window; ';
  end;

  -- ===== Companion dispute protects a real meetup =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  perform public.booking_dispute(b4, 'We met at the cafe but the member would not show the code.');

  -- ===== No-show refunds =====
  set local role anon;
  begin
    perform public.booking_jobs_no_show('wrong-secret-wrong-secret-wrong-secret-0000', 100);
    r := r || 'FAIL job ran without its secret; ';
  exception when insufficient_privilege then r := r || 'ok the job needs its integration secret; ';
  end;
  n := public.booking_jobs_no_show(sec, 100);
  r := r || case when n = 2 then 'ok two bookings past the window without an OTP were refunded; ' else 'FAIL refunded ' || n || '; ' end;
  n := public.booking_jobs_no_show(sec, 100);
  r := r || case when n = 0 then 'ok running again refunds nothing more; ' else 'FAIL second run ' || n || '; ' end;
  reset role;
  select string_agg(b.status || '/' || h.status, ',' order by array_position(array[b2, b3, b4, b5], b.id)) into t
    from public.bookings b join public.booking_token_holds h on h.booking_id = b.id where b.id in (b2, b3, b4, b5);
  r := r || case when t = 'cancelled/released,accepted/held,disputed/frozen,cancelled/released'
                 then 'ok refunded, still waiting, frozen for review, refunded; ' else 'FAIL states ' || coalesce(t, 'null') || '; ' end;
  select count(*) into n from public.token_ledger where idempotency_key in ('booking_refund:' || b2, 'booking_refund:' || b5);
  r := r || case when n = 2 then 'ok each refund posted exactly once; ' else 'FAIL refund entries ' || n || '; ' end;
  select balance into bal from public.token_wallets where user_id = mb;
  r := r || case when bal = bal0 - 360 then 'ok member keeps paying only for the met booking and the open ones; ' else 'FAIL balance ' || bal || ' vs ' || bal0 || '; ' end;
  select count(*) into n from public.notifications where user_id = mb and kind = 'booking_no_show';
  r := r || case when n = 2 then 'ok the member is told the tokens came back; ' else 'FAIL no-show notices ' || n || '; ' end;
  select count(*) into n from private.booking_job_runs where job = 'no_show' and affected = 2;
  r := r || case when n = 1 then 'ok the run is recorded; ' else 'FAIL job runs ' || n || '; ' end;

  -- ===== Admin switches =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_set_booking_release_rules(false, false, 60);
    r := r || 'FAIL member changed the rules; ';
  exception when insufficient_privilege then r := r || 'ok only admins change the release rules; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_set_booking_release_rules(true, true, 10);
    r := r || 'FAIL 10-minute window accepted; ';
  exception when invalid_parameter_value then r := r || 'ok the window stays between 30 and 180 minutes; ';
  end;
  perform public.admin_set_booking_release_rules(true, false, 90);
  reset role;
  select count(*) into n from public.booking_token_settings where id = 1 and not no_show_refund and no_show_grace_minutes = 90;
  r := r || case when n = 1 then 'ok admins can switch no-show refunds off; ' else 'FAIL switch; ' end;
  set local role anon;
  n := public.booking_jobs_no_show(sec, 100);
  r := r || case when n = 0 then 'ok with refunds off the job does nothing; ' else 'FAIL job ran while off; ' end;
  reset role;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
