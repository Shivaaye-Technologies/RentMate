-- Who may read a profile row directly, and whose name profile_names returns (20261128140000).
-- Runs only in the disposable PGlite harness and always rolls back. Every result must start with "ok".
do $$
declare
  r text := '';
  n int;
  t text;
  me uuid := gen_random_uuid();        -- ordinary free member
  unrel uuid := gen_random_uuid();     -- no relationship
  hid uuid := gen_random_uuid();       -- paused, no relationship
  liked uuid := gen_random_uuid();     -- me liked them
  liker uuid := gen_random_uuid();     -- they liked me
  mat uuid := gen_random_uuid();       -- mutual like (match)
  hidmat uuid := gen_random_uuid();    -- matched, then paused
  blk uuid := gen_random_uuid();       -- matched, then blocked me
  cm uuid := gen_random_uuid();        -- approved companion I booked
  modr uuid := gen_random_uuid();      -- moderator
  tst uuid := gen_random_uuid();       -- admin-assigned tester
  demo uuid := gen_random_uuid();      -- demo profile
  svc uuid;
  bk uuid;
  base timestamptz;
  many uuid[];
  claims_me text;
  mb2 uuid := gen_random_uuid();       -- matched, then I blocked them
  sb uuid := gen_random_uuid();        -- no relationship, I blocked them
  tb uuid := gen_random_uuid();        -- no relationship, they blocked me
  dsec text := 'discovery-scope-' || replace(gen_random_uuid()::text, '-', '');
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@scope.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[me, unrel, hid, liked, liker, mat, hidmat, blk, cm, modr, tst, demo]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Scope ' || left(u::text, 4), 30, 'friendship', 18, 60
  from unnest(array[me, unrel, hid, liked, liker, mat, hidmat, blk, cm, modr, tst, demo]) u;
  update public.profiles set hidden = true where id = hid;
  update public.profiles set is_tester = true where id = tst;
  update public.profiles set is_demo = true where id = demo;
  insert into private.user_roles (user_id, role) values (modr, 'moderator');
  claims_me := json_build_object('sub', me, 'role', 'authenticated')::text;

  -- Relationships, made the way members make them.
  set local role authenticated;
  perform set_config('request.jwt.claims', claims_me, true);
  insert into public.likes (liker_id, liked_id) values (me, liked), (me, mat), (me, hidmat), (me, blk);
  foreach t in array array[liker::text, mat::text, hidmat::text, blk::text] loop
    perform set_config('request.jwt.claims', json_build_object('sub', t, 'role', 'authenticated')::text, true);
    insert into public.likes (liker_id, liked_id) values (t::uuid, me);
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', blk, 'role', 'authenticated')::text, true);
  insert into public.blocks (blocker_id, blocked_id) values (blk, me);
  perform set_config('request.jwt.claims', json_build_object('sub', hidmat, 'role', 'authenticated')::text, true);
  update public.profiles set hidden = true where id = hidmat;
  perform set_config('request.jwt.claims', json_build_object('sub', tst, 'role', 'authenticated')::text, true);
  insert into public.likes (liker_id, liked_id) values (tst, demo);

  -- An approved companion and a booking from me.
  base := (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 11 hours') at time zone 'Asia/Kolkata';
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Friendly city guide', 'Pune', 'Baner');
  perform set_config('request.jwt.claims', json_build_object('sub', modr, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'Identity and age checked');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', claims_me, true);
  bk := public.booking_request(svc, base, 60, 'Cafe Good Luck, FC Road', '', 'scope-b1-0001');
  reset role;
  r := r || case when bk is not null and exists (select 1 from public.matches m where me in (m.user_a, m.user_b) and mat in (m.user_a, m.user_b))
               then 'ok setup: a match and a booking exist; ' else 'FAIL setup; ' end;

  -- ===== Direct table reads by an ordinary member =====
  set local role authenticated;
  perform set_config('request.jwt.claims', claims_me, true);
  select count(*) into n from public.profiles where id = me;
  r := r || case when n = 1 then 'ok own profile readable; ' else 'FAIL own ' || n || '; ' end;
  select count(*) into n from public.profiles where id = unrel;
  r := r || case when n = 0 then 'ok unrelated profile denied; ' else 'FAIL unrelated readable; ' end;
  select count(*) into n from public.profiles where id = hid;
  r := r || case when n = 0 then 'ok paused profile denied; ' else 'FAIL paused readable; ' end;
  select count(*) into n from public.profiles where id = liked;
  r := r || case when n = 1 then 'ok someone you liked is readable; ' else 'FAIL liked ' || n || '; ' end;
  select count(*) into n from public.profiles where id = liker;
  r := r || case when n = 1 then 'ok someone who liked you is readable; ' else 'FAIL liker ' || n || '; ' end;
  select count(*) into n from public.profiles where id = mat;
  r := r || case when n = 1 then 'ok a match is readable; ' else 'FAIL match ' || n || '; ' end;
  select count(*) into n from public.profiles where id = hidmat;
  r := r || case when n = 0 then 'ok a match who paused is not readable directly; ' else 'FAIL paused match readable; ' end;
  select count(*) into n from public.profiles where id = blk;
  r := r || case when n = 0 then 'ok a person who blocked you is denied; ' else 'FAIL blocked readable; ' end;
  select count(*) into n from public.profiles where id = cm;
  r := r || case when n = 1 then 'ok your booked companion is readable; ' else 'FAIL companion ' || n || '; ' end;
  select count(*) into n from public.profiles where id = demo;
  r := r || case when n = 0 then 'ok demo profile denied to non-testers; ' else 'FAIL demo readable; ' end;
  select count(*) into n from public.profiles where id <> me;
  r := r || case when n = 4 then 'ok a full-table read returns only related people (4); ' else 'FAIL table read ' || n || '; ' end;
  begin
    perform lat from public.profiles where id = mat;
    r := r || 'FAIL coordinates readable; ';
  exception when insufficient_privilege then r := r || 'ok private columns stay hidden; ';
  end;
  -- Discovery still works through its functions, and matches still resolve for chat (including a paused match).
  select count(*) into n from public.profiles_by_ids(array[mat, hidmat]);
  r := r || case when n = 2 then 'ok chat lookups still resolve matches; ' else 'FAIL profiles_by_ids ' || n || '; ' end;
  select count(*) into n from public.discover_profiles(500) d where d.id = unrel;
  r := r || case when n = 1 then 'ok discovery still finds unrelated people; ' else 'FAIL discovery ' || n || '; ' end;

  -- The companion sees the member who booked them.
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  select count(*) into n from public.profiles where id = me;
  r := r || case when n = 1 then 'ok companion reads their booking member; ' else 'FAIL booking member ' || n || '; ' end;
  select count(*) into n from public.profiles where id = unrel;
  r := r || case when n = 0 then 'ok companion cannot read unrelated members; ' else 'FAIL companion reads unrelated; ' end;

  -- Testers see demo profiles they relate to; moderators keep their previous access.
  perform set_config('request.jwt.claims', json_build_object('sub', tst, 'role', 'authenticated')::text, true);
  select count(*) into n from public.profiles where id = demo;
  r := r || case when n = 1 then 'ok tester reads a demo they liked; ' else 'FAIL tester demo ' || n || '; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', modr, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  select count(*) into n from public.profiles where id in (unrel, hid, me);
  r := r || case when n = 3 then 'ok moderator reads any profile, including paused; ' else 'FAIL moderator ' || n || '; ' end;
  select count(*) into n from public.profiles where id = demo;
  r := r || case when n = 0 then 'ok demo isolation still applies to moderators; ' else 'FAIL moderator demo; ' end;

  -- Members cannot widen their own access.
  perform set_config('request.jwt.claims', claims_me, true);
  begin
    insert into private.user_roles (user_id, role) values (me, 'moderator');
    r := r || 'FAIL member granted self a role; ';
  exception when insufficient_privilege then r := r || 'ok members cannot grant themselves a role; ';
  end;
  begin
    update public.profiles set is_tester = true where id = me;
    r := r || 'FAIL member became a tester; ';
  exception when insufficient_privilege then r := r || 'ok members cannot make themselves testers; ';
  end;

  -- ===== profile_names: only id and display_name, only with a reason =====
  select count(*) into n from public.profile_names(array[unrel, hid, blk, demo]);
  r := r || case when n = 0 then 'ok names withheld for unrelated, paused, blocking and demo people; ' else 'FAIL names leaked ' || n || '; ' end;
  select count(*) into n from public.profile_names(array[me, cm, mat]);
  r := r || case when n = 3 then 'ok names for self, booked companion and match; ' else 'FAIL names ' || n || '; ' end;
  many := array(select gen_random_uuid() from generate_series(1, 200)) || cm;
  select count(*) into n from public.profile_names(many);
  r := r || case when n = 0 then 'ok at most 200 ids per call; ' else 'FAIL id cap; ' end;
  select pg_get_function_result('public.profile_names(uuid[])'::regprocedure) into t;
  r := r || case when t = 'TABLE(id uuid, display_name text)' then 'ok only id and display_name are returned; ' else 'FAIL columns ' || t || '; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', unrel, 'role', 'authenticated')::text, true);
  select count(*) into n from public.profile_names(array[cm]);
  r := r || case when n = 1 then 'ok a listed companion name is public to members; ' else 'FAIL listed companion ' || n || '; ' end;
  select count(*) into n from public.profile_names(array[me]);
  r := r || case when n = 0 then 'ok a stranger cannot look up a member name; ' else 'FAIL stranger name; ' end;
  -- A booking member who pauses their dating profile keeps their name on the companion's bookings.
  reset role;
  update public.profiles set hidden = true where id = me;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  select count(*) into n from public.profile_names(array[me]);
  r := r || case when n = 1 then 'ok booking counterpart name survives pausing; ' else 'FAIL paused booking name ' || n || '; ' end;
  select count(*) into n from public.profiles where id = me;
  r := r || case when n = 0 then 'ok but the paused profile row itself is not readable; ' else 'FAIL paused row readable; ' end;
  reset role;

  -- ===== Blocks work in both directions: I block someone, or someone blocks me =====
  reset role;
  update public.profiles set hidden = false where id = me;
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@scope.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[mb2, sb, tb]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Scope ' || left(u::text, 4), 30, 'friendship', 18, 60 from unnest(array[mb2, sb, tb]) u;
  perform private.set_integration_secret('discovery', dsec);
  set local role authenticated;
  perform set_config('request.jwt.claims', claims_me, true);
  insert into public.likes (liker_id, liked_id) values (me, mb2);
  perform set_config('request.jwt.claims', json_build_object('sub', mb2, 'role', 'authenticated')::text, true);
  insert into public.likes (liker_id, liked_id) values (mb2, me);
  -- Before any block: the match is readable and both strangers are discoverable (so the checks below can fail).
  perform set_config('request.jwt.claims', claims_me, true);
  select count(*) into n from public.profiles where id = mb2;
  r := r || case when n = 1 then 'ok before blocking, the match is readable; ' else 'FAIL pre-block match ' || n || '; ' end;
  select count(*) into n from public.discover_candidates_for_api(dsec, 500) d where d.id in (sb, tb, unrel);
  r := r || case when n = 3 then 'ok before blocking, strangers are discoverable; ' else 'FAIL pre-block discovery ' || n || '; ' end;
  -- I block my match and a stranger; another stranger blocks me.
  insert into public.blocks (blocker_id, blocked_id) values (me, mb2), (me, sb);
  perform set_config('request.jwt.claims', json_build_object('sub', tb, 'role', 'authenticated')::text, true);
  insert into public.blocks (blocker_id, blocked_id) values (tb, me);

  -- Me (the blocker, or the one blocked by tb).
  perform set_config('request.jwt.claims', claims_me, true);
  select count(*) into n from public.profiles where id in (mb2, sb, tb);
  r := r || case when n = 0 then 'ok blocker cannot read blocked people (match or not) or a blocker; ' else 'FAIL blocker table read ' || n || '; ' end;
  select count(*) into n from public.profile_names(array[mb2, sb, tb]);
  r := r || case when n = 0 then 'ok no names across a block, either direction; ' else 'FAIL names across block ' || n || '; ' end;
  select count(*) into n from public.profiles_by_ids(array[mb2]);
  r := r || case when n = 0 then 'ok a blocked match disappears from chat lookups; ' else 'FAIL profiles_by_ids blocked ' || n || '; ' end;
  select count(*) into n from public.discover_candidates_for_api(dsec, 500) d where d.id in (mb2, sb, tb);
  r := r || case when n = 0 then 'ok full discovery list (Home, Nearby, Vibes) excludes blocks both ways; ' else 'FAIL discovery across block ' || n || '; ' end;
  select count(*) into n from public.discover_candidates_for_api(dsec, 500) d where d.id = unrel;
  r := r || case when n = 1 then 'ok the same list still has unrelated people; ' else 'FAIL control ' || n || '; ' end;
  select count(*) into n from public.discover_profiles(500) d where d.id in (mb2, sb, tb);
  r := r || case when n = 0 then 'ok discover_profiles excludes blocks both ways; ' else 'FAIL discover_profiles across block; ' end;

  -- The people I blocked, and the person who blocked me, cannot see me either.
  foreach t in array array[mb2::text, sb::text, tb::text] loop
    perform set_config('request.jwt.claims', json_build_object('sub', t, 'role', 'authenticated')::text, true);
    select count(*) into n from public.profiles where id = me;
    r := r || case when n = 0 then 'ok the other side cannot read me; ' else 'FAIL reverse table read; ' end;
    select count(*) into n from public.profile_names(array[me]);
    r := r || case when n = 0 then 'ok the other side gets no name for me; ' else 'FAIL reverse name; ' end;
    select count(*) into n from public.discover_candidates_for_api(dsec, 500) d where d.id = me;
    r := r || case when n = 0 then 'ok the other side cannot discover me; ' else 'FAIL reverse discovery; ' end;
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', mb2, 'role', 'authenticated')::text, true);
  select count(*) into n from public.profiles_by_ids(array[me]);
  r := r || case when n = 0 then 'ok the blocked match cannot open me in chat; ' else 'FAIL reverse profiles_by_ids; ' end;
  -- A moderator still sees both people (moderation of blocks and reports).
  perform set_config('request.jwt.claims', json_build_object('sub', modr, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  select count(*) into n from public.profiles where id in (me, mb2, sb, tb);
  r := r || case when n = 4 then 'ok a moderator outside the block still reads both sides; ' else 'FAIL moderator block view ' || n || '; ' end;
  reset role;

  -- ===== Signed-out callers =====
  set local role anon;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin
    perform 1 from public.profiles limit 1;
    r := r || 'FAIL anon read profiles; ';
  exception when insufficient_privilege then r := r || 'ok anon cannot read profiles; ';
  end;
  begin
    perform public.profile_names(array[cm]);
    r := r || 'FAIL anon ran profile_names; ';
  exception when insufficient_privilege then r := r || 'ok anon cannot run profile_names; ';
  end;
  reset role;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
