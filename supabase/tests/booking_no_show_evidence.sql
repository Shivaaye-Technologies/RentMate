-- No-show refunds respect meetup evidence (migration 20261201120000, the forward re-application of staging's 20261128110000). Always rolls back. Every result must start
-- with "ok". PGlite has one connection, so the OTP/job interleavings here run one after the other in both orders;
-- scripts/test-db-concurrency.sh races them on a real PostgreSQL server in CI.
do $$
declare
  adm uuid := gen_random_uuid();
  cm uuid := gen_random_uuid();
  cm2 uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  mb2 uuid := gen_random_uuid();
  sec text := 'Nq7Vr2Lt8Xp4Wz1Kn5Bs9Hd3Jf6Gc0Ya8Ue2Ti7Ro4Wl1Pq8Nv5Kb3Mc6Vx0Az3';
  r text := ''; n bigint; t text; ok boolean; code text; old_code text; bal bigint; bal0 bigint; kept bigint;
  base timestamptz; svc uuid; svc2 uuid;
  bL uuid; bN uuid; bC uuid; bD uuid; bD2 uuid; bO uuid; bJ uuid; bR uuid;
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@noshow.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[adm, cm, cm2, mb, mb2]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[adm, cm, cm2, mb, mb2]) u;
  insert into private.user_roles (user_id, role) values (adm, 'admin');
  update public.profiles set is_tester = true where id in (cm, cm2, mb, mb2);
  perform private.set_integration_secret('booking_jobs', sec);
  base := (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 6 hours') at time zone 'Asia/Kolkata';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Friendly city guide', 'Bengaluru', 'Indiranagar');
  perform set_config('request.jwt.claims', json_build_object('sub', cm2, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm2, 'Museum walks guide', 'Delhi', 'Saket');
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'Identity and age checked');
  perform public.admin_review_companion(cm2, 'approved', true, 'Identity and age checked');
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(mb, 1000, 'noshow-grant-1');
  perform public.admin_grant_sandbox_tokens(mb2, 1000, 'noshow-grant-2');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 240) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', cm2, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm2, 'coffee', 'Museum walk', 'hourly', 900, 120, 60, 240) returning id into svc2;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm2, d, 0, 1440 from generate_series(0, 6) d;

  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select balance into bal0 from public.token_wallets where user_id = mb;
  bL := public.booking_request_with_tokens(svc, base, 180, 'Third Wave Coffee, Indiranagar', '', 'ns-long-00001');
  bN := public.booking_request_with_tokens(svc, base + interval '4 hours', 60, 'Third Wave Coffee, Indiranagar', '', 'ns-none-00001');
  bC := public.booking_request_with_tokens(svc, base + interval '8 hours', 60, 'Third Wave Coffee, Indiranagar', '', 'ns-comp-00001');
  bD := public.booking_request_with_tokens(svc, base + interval '12 hours', 60, 'Third Wave Coffee, Indiranagar', '', 'ns-disp-00001');
  bD2 := public.booking_request_with_tokens(svc, base + interval '16 hours', 60, 'Third Wave Coffee, Indiranagar', '', 'ns-disp-00002');
  perform set_config('request.jwt.claims', json_build_object('sub', mb2, 'role', 'authenticated')::text, true);
  bO := public.booking_request_with_tokens(svc2, base, 60, 'National Museum, Janpath', '', 'ns-otp1-00001');
  bJ := public.booking_request_with_tokens(svc2, base + interval '4 hours', 60, 'National Museum, Janpath', '', 'ns-job1-00001');
  bR := public.booking_request_with_tokens(svc2, base + interval '8 hours', 60, 'National Museum, Janpath', '', 'ns-rply-00001');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  perform public.booking_respond(x, 'accept', null) from unnest(array[bL, bN, bC, bD, bD2]) x;
  perform set_config('request.jwt.claims', json_build_object('sub', cm2, 'role', 'authenticated')::text, true);
  perform public.booking_respond(x, 'accept', null) from unnest(array[bO, bJ, bR]) x;

  -- ===== Who may confirm, and when =====
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.booking_confirm_meetup(bL);
    r := r || 'FAIL confirmed before the start; ';
  exception when raise_exception then r := r || 'ok the meetup cannot be confirmed before it starts; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  begin
    perform public.booking_confirm_meetup(bL);
    r := r || 'FAIL companion used the member confirmation; ';
  exception when insufficient_privilege then r := r || 'ok only the member can confirm the meetup happened; ';
  end;
  reset role;

  -- Companion cm / member mb (laid end to end): bL 180 min, started 70 min ago (grace over, still running);
  -- bN no evidence; bC companion-only confirmation; bD companion dispute; bD2 member dispute.
  -- Companion cm2 / member mb2: bO OTP before the job; bJ job before the OTP; bR OTP replay (later).
  update public.bookings set starts_at = now() - interval '70 minutes', ends_at = now() + interval '110 minutes' where id = bL;
  update public.bookings set starts_at = now() - interval '140 minutes', ends_at = now() - interval '80 minutes' where id = bN;
  update public.bookings set starts_at = now() - interval '220 minutes', ends_at = now() - interval '160 minutes' where id = bC;
  update public.bookings set starts_at = now() - interval '300 minutes', ends_at = now() - interval '240 minutes' where id = bD;
  update public.bookings set starts_at = now() - interval '380 minutes', ends_at = now() - interval '320 minutes' where id = bD2;
  update public.bookings set starts_at = now() - interval '4 minutes', ends_at = now() + interval '56 minutes' where id = bO;
  update public.bookings set starts_at = now() - interval '130 minutes', ends_at = now() - interval '70 minutes' where id = bJ;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  perform public.booking_complete(bC);
  perform public.booking_dispute(bD, 'We met at the cafe but the member would not show the code.');
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  perform public.booking_dispute(bD2, 'The companion never arrived at the cafe.');

  -- ===== Correct OTP first, then the expiry job =====
  perform set_config('request.jwt.claims', json_build_object('sub', mb2, 'role', 'authenticated')::text, true);
  old_code := public.booking_checkin_code(bO);
  perform set_config('request.jwt.claims', json_build_object('sub', cm2, 'role', 'authenticated')::text, true);
  ok := public.booking_check_in(bO, old_code);
  r := r || case when ok then 'ok the correct OTP is accepted; ' else 'FAIL OTP refused; ' end;
  ok := public.booking_check_in(bO, old_code);
  r := r || case when ok then 'ok submitting the same OTP again is a no-op; ' else 'FAIL repeated OTP; ' end;

  -- ===== Expiry job =====
  set local role anon;
  n := public.booking_jobs_no_show(sec, 100);
  r := r || case when n = 2 then 'ok only the two bookings without any evidence were refunded; ' else 'FAIL refunded ' || n || '; ' end;
  n := public.booking_jobs_no_show(sec, 100);
  r := r || case when n = 0 then 'ok running the job again refunds nothing; ' else 'FAIL second run ' || n || '; ' end;
  n := public.booking_jobs_no_show(sec, 100);
  r := r || case when n = 0 then 'ok a third run is still a no-op; ' else 'FAIL third run ' || n || '; ' end;
  reset role;

  select string_agg(b.status || '/' || h.status, ',' order by array_position(array[bL, bN, bC, bD, bD2, bO, bJ], b.id)) into t
    from public.bookings b join public.booking_token_holds h on h.booking_id = b.id
   where b.id in (bL, bN, bC, bD, bD2, bO, bJ);
  r := r || case when t = 'accepted/held,cancelled/released,accepted/frozen,disputed/frozen,disputed/frozen,completed/settled,cancelled/released'
                 then 'ok long booking waits, no-show refunded, companion claim frozen, disputes held, OTP settled, no-show refunded; '
                 else 'FAIL states ' || coalesce(t, 'null') || '; ' end;
  select count(*) into n from public.token_ledger where idempotency_key in ('booking_refund:' || bN, 'booking_refund:' || bJ);
  r := r || case when n = 2 then 'ok each refund posted exactly once; ' else 'FAIL refund entries ' || n || '; ' end;
  select count(*) into n from public.token_ledger where idempotency_key like 'booking_refund:%'
     and idempotency_key in ('booking_refund:' || bL, 'booking_refund:' || bC, 'booking_refund:' || bD, 'booking_refund:' || bD2, 'booking_refund:' || bO);
  r := r || case when n = 0 then 'ok nothing with evidence or a dispute was refunded; ' else 'FAIL evidence refunded ' || n || '; ' end;
  select count(*) into n from public.creator_booking_earnings where booking_id = bO;
  r := r || case when n = 1 then 'ok the OTP booking settled once and the job left it alone; ' else 'FAIL OTP earnings ' || n || '; ' end;
  select count(*) into n from public.notifications where booking_id = bC and kind = 'booking_under_review';
  r := r || case when n = 2 then 'ok both sides are told a moderator will review the companion-only claim; ' else 'FAIL review notices ' || n || '; ' end;
  select count(*) into n from private.booking_job_runs where job = 'review' and affected = 1;
  r := r || case when n = 1 then 'ok the review hand-off is recorded; ' else 'FAIL review runs ' || n || '; ' end;

  -- ===== Expiry job first, then an OTP for the refunded booking =====
  update public.bookings set starts_at = now() - interval '4 minutes', ends_at = now() + interval '56 minutes' where id = bJ;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb2, 'role', 'authenticated')::text, true);
  begin
    perform public.booking_checkin_code(bJ);
    r := r || 'FAIL code issued for a refunded booking; ';
  exception when others then r := r || 'ok no code for a booking the job refunded; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', cm2, 'role', 'authenticated')::text, true);
  begin
    perform public.booking_check_in(bJ, '123456');
    r := r || 'FAIL check-in after the refund; ';
  exception when raise_exception then r := r || 'ok an OTP after the refund is refused; ';
  end;
  reset role;
  select count(*) into n from public.creator_booking_earnings where booking_id = bJ;
  r := r || case when n = 0 then 'ok a refunded booking can never also settle; ' else 'FAIL refunded and settled; ' end;

  -- ===== OTP replay: a used code is single-use and bound to its booking =====
  update public.bookings set starts_at = now() - interval '10 minutes', ends_at = now() + interval '50 minutes' where id = bR;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb2, 'role', 'authenticated')::text, true);
  code := public.booking_checkin_code(bR);
  perform set_config('request.jwt.claims', json_build_object('sub', cm2, 'role', 'authenticated')::text, true);
  if code = old_code then
    r := r || 'ok (codes happened to match; replay check skipped this run); ';
  else
    ok := public.booking_check_in(bR, old_code);
    r := r || case when not ok then 'ok a code used on another booking is refused; ' else 'FAIL replayed code accepted; ' end;
  end if;
  ok := public.booking_check_in(bR, code);
  r := r || case when ok then 'ok the booking''s own code still works once; ' else 'FAIL own code; ' end;
  reset role;
  select count(*) into n from public.creator_booking_earnings where booking_id = bR;
  r := r || case when n = 1 then 'ok one settlement for the replay booking; ' else 'FAIL replay earnings ' || n || '; ' end;

  -- ===== Long booking: the member confirms after the grace window =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  perform public.booking_confirm_meetup(bL);
  perform public.booking_confirm_meetup(bL);
  reset role;
  select count(*) into n from public.booking_completion_confirmations where booking_id = bL and user_id = mb;
  r := r || case when n = 1 then 'ok the member can confirm a long meetup while it is running (once); ' else 'FAIL confirmations ' || n || '; ' end;
  select count(*) into n from public.booking_messages where booking_id = bL and body like 'The member confirmed the meetup%';
  r := r || case when n = 1 then 'ok one system message for the confirmation; ' else 'FAIL confirmation messages ' || n || '; ' end;
  -- The long booking has now ended; the job must still not refund it.
  update public.bookings set starts_at = now() - interval '400 minutes', ends_at = now() - interval '220 minutes' where id = bL;
  set local role anon;
  n := public.booking_jobs_no_show(sec, 100);
  reset role;
  select b.status || '/' || h.status into t from public.bookings b join public.booking_token_holds h on h.booking_id = b.id where b.id = bL;
  r := r || case when n = 0 and t = 'accepted/held' then 'ok a member-confirmed meetup is never refunded, even after it ends; '
                 else 'FAIL confirmed booking ' || n || ' ' || coalesce(t, 'null') || '; ' end;
  -- After the dispute window the settle job completes it on the member's confirmation.
  update public.bookings set starts_at = now() - interval '1700 minutes', ends_at = now() - interval '1520 minutes' where id = bL;
  set local role anon;
  perform public.booking_jobs_settle(sec, 100);
  reset role;
  select b.status || '/' || h.status into t from public.bookings b join public.booking_token_holds h on h.booking_id = b.id where b.id = bL;
  select count(*) into n from public.creator_booking_earnings where booking_id = bL;
  r := r || case when t = 'completed/settled' and n = 1 then 'ok the settle job pays the companion once for the confirmed meetup; '
                 else 'FAIL settle ' || coalesce(t, 'null') || ' earnings ' || n || '; ' end;

  -- ===== Moderator resolution of disputes =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_resolve_booking_tokens(bD, 'refund', 'I want my tokens back');
    r := r || 'FAIL member resolved their own dispute; ';
  exception when insufficient_privilege then r := r || 'ok only moderators resolve disputed tokens; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform public.admin_resolve_booking_tokens(bD, 'settle', 'Both confirmed the meetup to support');
  perform public.admin_resolve_booking_tokens(bD2, 'refund', 'Companion did not attend');
  begin
    perform public.admin_resolve_booking_tokens(bD2, 'refund', 'Companion did not attend (again)');
    r := r || 'FAIL second refund decision; ';
  exception when raise_exception then r := r || 'ok a dispute can only be decided once; ';
  end;
  reset role;
  select string_agg(b.status || '/' || h.status, ',' order by array_position(array[bD, bD2], b.id)) into t
    from public.bookings b join public.booking_token_holds h on h.booking_id = b.id where b.id in (bD, bD2);
  r := r || case when t = 'completed/settled,cancelled/released' then 'ok disputed tokens stayed held until the moderator decided; '
                 else 'FAIL resolutions ' || coalesce(t, 'null') || '; ' end;
  select count(*) into n from public.token_ledger where idempotency_key = 'booking_refund:' || bD2;
  r := r || case when n = 1 then 'ok the moderator refund posted once; ' else 'FAIL moderator refunds ' || n || '; ' end;
  select count(*) into n from public.creator_booking_earnings where booking_id = bD;
  r := r || case when n = 1 then 'ok the moderator settlement paid once; ' else 'FAIL moderator settlements ' || n || '; ' end;

  -- The member paid exactly for the settled bookings (bL, bD) and the one still under review (bC).
  select sum(h.tokens) into kept from public.booking_token_holds h where h.booking_id in (bL, bC, bD);
  select balance into bal from public.token_wallets where user_id = mb;
  r := r || case when bal = bal0 - kept then 'ok the member''s balance matches the decisions exactly; '
                 else 'FAIL balance ' || bal || ' expected ' || (bal0 - kept) || '; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
