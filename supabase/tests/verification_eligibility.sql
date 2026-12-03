-- Verification and companion eligibility (migration 20261203090000): defaults off, secret-guarded vendor results,
-- idempotent events, no identity data readable by members, enforcement of likes, messages, bookings, companion
-- approval and listings, the first-approval date, and the Premium rule with the female first-month exemption.
-- Always rolls back. Every result must start with "ok".
do $$
declare
  fixed boolean := to_regprocedure('public.payouts_mark_rejected(text,uuid,text)') is not null;  -- 20261203130000 installed
  sup uuid := gen_random_uuid();  -- super admin
  adm uuid := gen_random_uuid();  -- admin
  cf uuid := gen_random_uuid();   -- companion, KYC female
  cmale uuid := gen_random_uuid(); -- companion, KYC male
  mb uuid := gen_random_uuid();   -- member
  r text := ''; t text; n bigint; ok boolean; dt text; st record; e record;
  base timestamptz; svc uuid; svc2 uuid; b1 uuid; b2 uuid; fa timestamptz;
  secret text := 'Ver1fication_Secret-Ab3dEfGhIjKlMnOpQrStUv';
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@verify.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[sup, adm, cf, cmale, mb]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[sup, adm, cf, cmale, mb]) u;
  insert into private.user_roles (user_id, role) values (sup, 'super_admin'), (adm, 'admin');
  update public.profiles set is_tester = true where id in (cf, cmale, mb);
  perform private.set_integration_secret('verification', secret);
  base := (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 11 hours') at time zone 'Asia/Kolkata';

  -- ===== Defaults and owner-level locks =====
  select * into st from public.verification_settings where id = 1;
  r := r || case when not st.enforced and not st.premium_rule_enabled and st.female_grace_days = 30
                 then 'ok enforcement and the Premium rule start off (30-day exemption); ' else 'FAIL defaults; ' end;
  begin
    update public.verification_settings set premium_rule_enabled = true where id = 1;
    r := r || 'FAIL Premium rule on without approval; ';
  exception when check_violation then r := r || 'ok the Premium rule cannot be on without an approval reference; ';
  end;
  begin
    perform private.set_integration_secret('payments', 'Pay_Secret-Ab3dEfGhIjKlMnOpQrStUvWx12');
    perform private.set_integration_secret('discovery', 'Disc_Secret-Ab3dEfGhIjKlMnOpQrStUvWx12');
    r := r || 'ok payments and discovery secrets are accepted names; ';
  exception when others then r := r || 'FAIL secret names ' || sqlerrm || '; ';
  end;
  -- Regression: redefining the notification kinds must keep every kind that existed before.
  begin
    insert into public.notifications (user_id, kind, title, body)
    select mb, k, 'Test', 'Test'
    from unnest(array['booking_requested', 'booking_pending', 'booking_accepted', 'booking_rejected',
      'booking_cancelled', 'booking_completed', 'booking_disputed', 'dispute_resolved', 'review_received',
      'companion_reviewed', 'account_suspended', 'account_restored', 'appeal_decided', 'booking_checked_in',
      'booking_under_review', 'booking_no_show', 'booking_place', 'verification_updated', 'gift_received',
      'withdrawal_updated', 'payment_updated']) k;
    r := r || 'ok every earlier notification kind is still allowed, plus the new ones; ';
    delete from public.notifications where user_id = mb;
  exception when check_violation then r := r || 'FAIL a notification kind was dropped ' || sqlerrm || '; ';
  end;

  set local role authenticated;

  -- ===== Reading =====
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select * into st from public.my_verification_status();
  r := r || case when not st.phone and not st.email and not st.selfie and not st.government_id and not st.enforced
                      and not st.member_ready and not st.companion_ready
                 then 'ok a new member has no checks and sees booleans only; ' else 'FAIL status; ' end;
  begin
    select count(*) into n from private.user_verifications;
    r := r || 'FAIL members read verification records; ';
  exception when insufficient_privilege then r := r || 'ok members cannot read verification records; ';
  end;
  begin
    select count(*) into n from public.verification_settings;
    r := r || 'FAIL members read settings; ';
  exception when insufficient_privilege then r := r || 'ok members cannot read the settings table; ';
  end;
  -- Not enforced: an unverified member can still like.
  insert into public.likes (liker_id, liked_id) values (mb, adm);
  r := r || 'ok while enforcement is off, unverified members can like; ';

  -- ===== Vendor results (secret-guarded, idempotent) =====
  begin
    if fixed then
      perform public.verification_record_result('wrong-secret', 'evt-selfie-mb-0001', mb, 'selfie', 'verified', 'vendor_x', 'ref-1', clock_timestamp());
    else
      perform public.verification_record_result('wrong-secret', 'evt-selfie-mb-0001', mb, 'selfie', 'verified', 'vendor_x', 'ref-1');
    end if;
    r := r || 'FAIL wrong secret accepted; ';
  exception when insufficient_privilege then r := r || 'ok a wrong webhook secret is refused; ';
  end;
  if fixed then
    t := public.verification_record_result(secret, 'evt-selfie-mb-0001', mb, 'selfie', 'verified', 'vendor_x', 'ref-1', clock_timestamp());
  else
    t := public.verification_record_result(secret, 'evt-selfie-mb-0001', mb, 'selfie', 'verified', 'vendor_x', 'ref-1');
  end if;
  r := r || case when t = 'verified' then 'ok a signed selfie result is recorded; ' else 'FAIL selfie ' || t || '; ' end;
  if fixed then
    t := public.verification_record_result(secret, 'evt-selfie-mb-0001', mb, 'selfie', 'failed', 'vendor_x', 'ref-1', clock_timestamp());
  else
    t := public.verification_record_result(secret, 'evt-selfie-mb-0001', mb, 'selfie', 'failed', 'vendor_x', 'ref-1');
  end if;
  select * into st from public.my_verification_status();
  r := r || case when t = 'duplicate' and st.selfie then 'ok a replayed event changes nothing; ' else 'FAIL replay ' || t || '; ' end;
  if fixed then
    t := public.verification_record_result(secret, 'evt-gid-cmale-0001', cmale, 'government_id', 'verified', 'vendor_x',
                                         'ref-2', clock_timestamp(), false, 'male', '1234');
  else
    t := public.verification_record_result(secret, 'evt-gid-cmale-0001', cmale, 'government_id', 'verified', 'vendor_x',
                                         'ref-2', false, 'male', '1234');
  end if;
  r := r || case when t = 'failed' then 'ok an ID that does not prove 18+ is stored as failed; ' else 'FAIL minor ID ' || t || '; ' end;
  if fixed then
    t := public.verification_record_result(secret, 'evt-gid-cmale-0002', cmale, 'government_id', 'verified', 'vendor_x',
                                         'ref-3', clock_timestamp(), true, 'male', 'ab12');
  else
    t := public.verification_record_result(secret, 'evt-gid-cmale-0002', cmale, 'government_id', 'verified', 'vendor_x',
                                         'ref-3', true, 'male', 'ab12');
  end if;
  if fixed then
    t := public.verification_record_result(secret, 'evt-gid-cf-0001', cf, 'government_id', 'verified', 'vendor_x',
                                         'ref-4', clock_timestamp(), true, 'female', '9876');
  else
    t := public.verification_record_result(secret, 'evt-gid-cf-0001', cf, 'government_id', 'verified', 'vendor_x',
                                         'ref-4', true, 'female', '9876');
  end if;
  if fixed then
    perform public.verification_record_result(secret, 'evt-selfie-cf-0001', cf, 'selfie', 'verified', 'vendor_x', 'ref-5', clock_timestamp());
  else
    perform public.verification_record_result(secret, 'evt-selfie-cf-0001', cf, 'selfie', 'verified', 'vendor_x', 'ref-5');
  end if;
  if fixed then
    perform public.verification_record_result(secret, 'evt-selfie-cm-0001', cmale, 'selfie', 'verified', 'vendor_x', 'ref-6', clock_timestamp());
  else
    perform public.verification_record_result(secret, 'evt-selfie-cm-0001', cmale, 'selfie', 'verified', 'vendor_x', 'ref-6');
  end if;
  reset role;
  select id_last4 into t from private.user_verifications where user_id = cmale and kind = 'government_id';
  r := r || case when t = 'AB12' then 'ok only the last four ID characters are kept; ' else 'FAIL last4 ' || coalesce(t, 'null') || '; ' end;
  select count(*) into n from public.notifications where user_id = cf and kind = 'verification_updated';
  r := r || case when n = 2 then 'ok each result notifies the member (no details); ' else 'FAIL notifications ' || n || '; ' end;
  set local role authenticated;

  -- ===== Admin review and switches =====
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_record_verification(mb, 'selfie', 'verified', 'ok');
    r := r || 'FAIL review without a note; ';
  exception when invalid_parameter_value then r := r || 'ok a manual review needs a note; ';
  end;
  begin
    perform public.admin_set_verification_enforced(true, 'Vendors are live');
    r := r || 'FAIL admin switched enforcement; ';
  exception when insufficient_privilege then r := r || 'ok only super admins switch enforcement; ';
  end;
  select count(*) into n from public.admin_user_verification(cf) where status = 'verified';
  r := r || case when n = 2 then 'ok moderators can see a member''s check results; ' else 'FAIL admin view ' || n || '; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_user_verification(cf);
    r := r || 'FAIL member read admin view; ';
  exception when insufficient_privilege then r := r || 'ok members cannot use the admin view; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', sup, 'role', 'authenticated')::text, true);
  perform public.admin_set_verification_enforced(true, 'Vendors are live in staging');
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(mb, 5000, 'grant-verify-mb-1');

  -- ===== Enforcement: members =====
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    insert into public.likes (liker_id, liked_id) values (mb, cf);
    r := r || 'FAIL unverified like; ';
  exception when raise_exception then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'verification:phone,email' then 'ok likes need the missing checks, named in the detail; '
                   else 'FAIL like detail ' || dt || '; ' end;
  end;
  reset role;
  update auth.users set phone_confirmed_at = now(), email_confirmed_at = now() where id in (mb, cf, cmale);
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.likes (liker_id, liked_id) values (mb, cf);
  select * into st from public.my_verification_status();
  r := r || case when st.member_ready and not st.companion_ready and st.enforced
                 then 'ok a member with phone, email and selfie can like; ' else 'FAIL verified like; ' end;

  -- ===== Enforcement: companions =====
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cf, 'Friendly city guide', 'Pune', 'Baner');
  perform set_config('request.jwt.claims', json_build_object('sub', cmale, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cmale, 'Museum walks guide', 'Pune', 'Aundh');
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (mb, 'Coffee companion', 'Pune', 'Baner');
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_review_companion(mb, 'approved', true, 'Looks fine');
    r := r || 'FAIL approved without ID; ';
  exception when raise_exception then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'verification:government_id' then 'ok a companion without a verified ID cannot be approved; '
                   else 'FAIL approval detail ' || dt || '; ' end;
  end;
  perform public.admin_review_companion(cf, 'approved', true, 'Identity and age checked');
  perform public.admin_review_companion(cmale, 'approved', true, 'Identity and age checked');
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens)
      values (mb, 'coffee', 'Coffee chat', 'hourly', 900, 100);
    r := r || 'FAIL unverified listing; ';
  exception when raise_exception then r := r || 'ok an unverified companion cannot publish a listing; ';
  end;
  begin
    insert into public.companion_availability (companion_id, weekday, start_minute, end_minute) values (mb, 1, 600, 900);
    r := r || 'FAIL unverified availability; ';
  exception when raise_exception then r := r || 'ok an unverified companion cannot set availability; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cf, 'coffee', 'Coffee and conversation', 'hourly', 900, 100, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cf, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', cmale, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cmale, 'coffee', 'Museum and coffee', 'hourly', 900, 100, 60, 180) returning id into svc2;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cmale, d, 0, 1440 from generate_series(0, 6) d;
  select * into e from public.my_companion_eligibility();
  r := r || case when e.approved and e.verification_ok and e.bookable and not e.premium_rule_enabled and e.blockers = '{}'
                 then 'ok a verified, approved companion is bookable; ' else 'FAIL eligibility ' || e.blockers::text || '; ' end;

  -- First approval date: set once by the database, never moved.
  reset role;
  select first_approved_at into fa from public.companion_profiles where user_id = cf;
  update public.companion_profiles set first_approved_at = now() + interval '1 year' where user_id = cf;
  update public.companion_profiles set status = 'paused' where user_id = cf;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cf, 'approved', true, 'Back from a pause');
  reset role;
  select first_approved_at = fa into ok from public.companion_profiles where user_id = cf;
  r := r || case when ok and fa is not null then 'ok the first approval date never moves, even on re-approval; '
                 else 'FAIL first approval moved; ' end;
  set local role authenticated;

  -- Bookings need a verified member and a bookable companion.
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, base, 60, 'Cafe Good Luck, FC Road', '', 'verify-book-0001');
  b2 := public.booking_request_with_tokens(svc2, base + interval '2 hours', 60, 'Cafe Good Luck, FC Road', '', 'verify-book-0002');
  r := r || case when b1 is not null and b2 is not null then 'ok verified members can book bookable companions; ' else 'FAIL booking; ' end;

  -- ===== Premium rule =====
  perform set_config('request.jwt.claims', json_build_object('sub', sup, 'role', 'authenticated')::text, true);
  begin
    perform public.admin_set_premium_rule(true, null);
    r := r || 'FAIL Premium rule on without approval; ';
  exception when invalid_parameter_value then r := r || 'ok switching the Premium rule on needs the legal approval reference; ';
  end;
  perform public.admin_set_premium_rule(true, 'Legal opinion LO-2026-12 (test)');
  perform set_config('request.jwt.claims', json_build_object('sub', cmale, 'role', 'authenticated')::text, true);
  begin
    perform public.booking_respond(b2, 'accept');
    r := r || 'FAIL male companion accepted without Premium; ';
  exception when raise_exception then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'companion:premium' then 'ok a male companion without Premium cannot accept; '
                   else 'FAIL accept detail ' || dt || '; ' end;
  end;
  select * into e from public.my_companion_eligibility();
  r := r || case when not e.bookable and e.blockers = '{premium}' and e.exemption_ends_at is null
                 then 'ok the companion sees that Premium is what is missing; ' else 'FAIL male eligibility; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  perform public.booking_respond(b1, 'accept');
  select * into e from public.my_companion_eligibility();
  r := r || case when e.bookable and e.exemption_ends_at > now() + interval '29 days'
                 then 'ok a KYC-female companion in her first month accepts without Premium; ' else 'FAIL female exemption; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  select count(*) into n from public.companions_bookable(array[cf, cmale]) where bookable;
  r := r || case when n = 1 then 'ok members see which companions are unavailable; ' else 'FAIL bookable list ' || n || '; ' end;
  begin
    perform public.booking_request_with_tokens(svc2, base + interval '4 hours', 60, 'Cafe Good Luck, FC Road', '', 'verify-book-0003');
    r := r || 'FAIL booked a blocked companion; ';
  exception when raise_exception then r := r || 'ok members cannot request a companion who needs Premium; ';
  end;

  -- After the first month the exemption ends.
  reset role;
  alter table public.companion_profiles disable trigger b_companion_verification;
  update public.companion_profiles set first_approved_at = now() - interval '31 days' where user_id = cf;
  alter table public.companion_profiles enable trigger b_companion_verification;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cf, 'role', 'authenticated')::text, true);
  select * into e from public.my_companion_eligibility();
  r := r || case when not e.bookable and e.blockers = '{premium}' then 'ok the exemption ends after 30 days; ' else 'FAIL exemption end; ' end;

  -- Premium restores eligibility.
  reset role;
  insert into public.subscription_entitlements (user_id, plan_key, status, provider, provider_purchase_id,
                                                current_period_start, current_period_end, verified_at)
  values (cmale, 'monthly', 'active', 'admin', 'verify-test-1', now() - interval '1 day', now() + interval '29 days', now());
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cmale, 'role', 'authenticated')::text, true);
  perform public.booking_respond(b2, 'accept');
  r := r || 'ok a companion with active Premium accepts again; ';

  -- Switching off is audited and needs no approval.
  perform set_config('request.jwt.claims', json_build_object('sub', sup, 'role', 'authenticated')::text, true);
  perform public.admin_set_premium_rule(false, null);
  perform public.admin_set_verification_enforced(false, 'Back to testing');
  reset role;
  select count(*) into n from public.moderation_actions
  where action in ('premium_rule_on', 'premium_rule_off', 'verification_enforced_on', 'verification_enforced_off');
  r := r || case when n = 4 then 'ok every switch is in the audit log; ' else 'FAIL audit ' || n || '; ' end;
  begin
    update private.user_verification_events set status = 'verified';
    r := r || 'FAIL events edited; ';
  exception when others then r := r || 'ok verification events are append-only; ';
  end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
