-- Free discovery limit (20261128130000). Runs only in the disposable PGlite harness; everything is rolled back.
do $$
declare
  r text := '';
  free_m uuid := gen_random_uuid();
  paid_m uuid := gen_random_uuid();
  t uuid;
  i int;
  n int;
  sec text := 'discovery-secret-' || replace(gen_random_uuid()::text, '-', '');
  ids uuid[] := array[]::uuid[];
begin
  for i in 1..10 loop
    t := gen_random_uuid();
    ids := array_append(ids, t);
    insert into auth.users(id, email, aud, role) values (t, t::text || '@cap.test', 'authenticated', 'authenticated');
    insert into public.profiles(id, display_name, age, looking_for, age_min, age_max)
    values (t, 'Cap target ' || i, 30, 'friendship', 18, 60);
  end loop;
  foreach t in array array[free_m, paid_m] loop
    insert into auth.users(id, email, aud, role) values (t, t::text || '@cap.test', 'authenticated', 'authenticated');
    insert into public.profiles(id, display_name, age, looking_for, age_min, age_max)
    values (t, 'Cap member', 30, 'friendship', 18, 60);
  end loop;
  insert into public.subscription_entitlements(user_id, plan_key, status, provider, provider_purchase_id,
    current_period_start, current_period_end, verified_at)
  values (paid_m, 'monthly', 'active', 'admin', 'cap-test-' || paid_m, now() - interval '1 minute',
          now() + interval '30 days', now());
  perform private.set_integration_secret('discovery', sec);

  -- The 10 cap targets are the only people besides the two members, so a subscriber sees 11 (10 + the free member).
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', free_m, 'role', 'authenticated')::text, true);
  select count(*) into n from public.discover_profiles(500) d where d.id = any (ids || paid_m);
  r := r || case when n = 6 then 'ok free member gets 6 from discover_profiles; ' else 'FAIL free got ' || n || '; ' end;
  select count(*) into n from public.discover_profiles(3);
  r := r || case when n <= 3 then 'ok a smaller request stays smaller; ' else 'FAIL limit 3 got ' || n || '; ' end;
  select count(*) into n from public.discover_profiles(null);
  r := r || case when n <= 6 then 'ok a null limit is still capped; ' else 'FAIL null limit got ' || n || '; ' end;

  -- The API path: full list with the secret, refused without it or with a wrong one.
  select count(*) into n from public.discover_candidates_for_api(sec, 500) d where d.id = any (ids || paid_m);
  r := r || case when n = 11 then 'ok the API gets the full list with the secret; ' else 'FAIL api got ' || n || '; ' end;
  begin
    perform public.discover_candidates_for_api('wrong-secret-wrong-secret-wrong-secret', 500);
    r := r || 'FAIL a wrong secret was accepted; ';
  exception when insufficient_privilege then r := r || 'ok a wrong secret is refused; ';
  end;
  begin
    perform public.discover_candidates_for_api(null, 500);
    r := r || 'FAIL a missing secret was accepted; ';
  exception when insufficient_privilege then r := r || 'ok a missing secret is refused; ';
  end;

  -- Subscribers keep the full list from discover_profiles.
  perform set_config('request.jwt.claims', json_build_object('sub', paid_m, 'role', 'authenticated')::text, true);
  select count(*) into n from public.discover_profiles(500) d where d.id = any (ids || free_m);
  r := r || case when n = 11 then 'ok a subscriber gets everyone; ' else 'FAIL subscriber got ' || n || '; ' end;
  reset role;

  -- An expired or unverified subscription is free again.
  update public.subscription_entitlements set current_period_end = now() - interval '1 second',
    current_period_start = now() - interval '31 days' where user_id = paid_m;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', paid_m, 'role', 'authenticated')::text, true);
  select count(*) into n from public.discover_profiles(500);
  r := r || case when n <= 6 then 'ok an expired subscription is capped again; ' else 'FAIL expired got ' || n || '; ' end;
  reset role;

  -- Admin-assigned testers keep the full list (demo QA); a free member who is not a tester stays capped.
  update public.profiles set is_tester = true where id = free_m;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', free_m, 'role', 'authenticated')::text, true);
  select count(*) into n from public.discover_profiles(500) d where d.id = any (ids || paid_m);
  r := r || case when n = 11 then 'ok a tester gets everyone; ' else 'FAIL tester got ' || n || '; ' end;
  begin
    update public.profiles set is_tester = false where id = free_m;
    update public.profiles set is_tester = true where id = paid_m;
    r := r || 'FAIL a member changed the tester flag; ';
  exception when insufficient_privilege then r := r || 'ok members cannot grant themselves the tester exemption; ';
  end;
  reset role;
  update public.profiles set is_tester = false where id = free_m;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', free_m, 'role', 'authenticated')::text, true);
  select count(*) into n from public.discover_profiles(500);
  r := r || case when n <= 6 then 'ok a non-tester free member is capped; ' else 'FAIL non-tester got ' || n || '; ' end;
  reset role;

  -- Signed-out callers cannot run either function.
  set local role anon;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin
    perform public.discover_profiles(500);
    r := r || 'FAIL anon ran discover_profiles; ';
  exception when insufficient_privilege then r := r || 'ok anon cannot run discover_profiles; ';
  end;
  begin
    perform public.discover_candidates_for_api(sec, 500);
    r := r || 'FAIL anon ran discover_candidates_for_api; ';
  exception when insufficient_privilege then r := r || 'ok anon cannot run discover_candidates_for_api; ';
  end;
  reset role;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
