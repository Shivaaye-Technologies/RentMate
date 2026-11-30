do $$
declare
  visible_count integer;
  liked boolean := false;
begin
  insert into auth.users (id, email, aud, role, instance_id) values
    ('00000000-0000-4000-8000-000000000021', 'ordinary@demo-retired.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
    ('00000000-0000-4000-8000-000000000022', 'tester@demo-retired.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
    ('00000000-0000-4000-8000-000000000023', 'fictional@demo-retired.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

  insert into public.profiles (id, display_name, age, interests, looking_for, age_min, age_max, lat, lng, is_demo, is_tester)
  values
    ('00000000-0000-4000-8000-000000000021', 'Ordinary member', 28, '{music}', 'relationship', 18, 45, 28.61, 77.21, false, false),
    ('00000000-0000-4000-8000-000000000022', 'Sandbox tester', 28, '{music}', 'relationship', 18, 45, 28.61, 77.21, false, true),
    ('00000000-0000-4000-8000-000000000023', 'Retired fictional profile', 28, '{music}', 'relationship', 18, 45, 28.61, 77.21, true, false);

  set local role authenticated;
  perform set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-4000-8000-000000000022","role":"authenticated"}',
    true
  );

  if not private.is_tester() then
    raise exception 'Sandbox tester flag stopped working';
  end if;

  if to_regprocedure('public.demo_mode_profiles(integer)') is not null
     or to_regprocedure('private.demo_mode_profiles(integer)') is not null then
    raise exception 'Demo profile RPC still exists';
  end if;

  if to_regprocedure('public.demo_profile_ids()') is not null
     or to_regprocedure('private.demo_profile_ids()') is not null then
    raise exception 'Demo profile ID RPC still exists';
  end if;

  if exists (
    select 1 from pg_trigger
    where not tgisinternal
      and tgname in ('likes_demo_like_back', 'messages_demo_auto_reply')
  ) then
    raise exception 'A simulated likes/messages trigger is still enabled';
  end if;

  select count(*) into visible_count
  from public.profiles
  where id = '00000000-0000-4000-8000-000000000023';

  if visible_count <> 0 then
    raise exception 'Sandbox tester can read a retired demo profile';
  end if;

  select count(*) into visible_count
  from public.discover_profiles()
  where id = '00000000-0000-4000-8000-000000000023';

  if visible_count <> 0 then
    raise exception 'Sandbox tester can discover a retired demo profile';
  end if;

  select count(*) into visible_count
  from public.profiles_by_ids(array['00000000-0000-4000-8000-000000000023'::uuid]);

  if visible_count <> 0 then
    raise exception 'Sandbox tester can read a retired demo profile by id';
  end if;

  begin
    insert into public.likes (liker_id, liked_id)
    values ('00000000-0000-4000-8000-000000000022', '00000000-0000-4000-8000-000000000023');
    liked := true;
  exception when others then
    liked := false;
  end;

  if liked then
    raise exception 'Sandbox tester can like a retired demo profile';
  end if;

  -- Repeat the visibility checks as an ordinary account, not only a sandbox tester.
  perform set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-4000-8000-000000000021","role":"authenticated"}',
    true
  );

  select count(*) into visible_count
  from public.profiles
  where id = '00000000-0000-4000-8000-000000000023';

  if visible_count <> 0 then
    raise exception 'Ordinary member can read a retired demo profile';
  end if;

  select count(*) into visible_count
  from public.discover_profiles()
  where id = '00000000-0000-4000-8000-000000000023';

  if visible_count <> 0 then
    raise exception 'Ordinary member can discover a retired demo profile';
  end if;

  select count(*) into visible_count
  from public.profiles_by_ids(array['00000000-0000-4000-8000-000000000023'::uuid]);

  if visible_count <> 0 then
    raise exception 'Ordinary member can fetch a retired demo profile by id';
  end if;

  reset role;

  raise exception 'ROLLED BACK. RESULTS: ok sandbox tester flag remains isolated; ok demo profile RPCs removed; ok simulated social triggers removed; ok tester cannot read, discover, fetch or like demo rows; ok ordinary member cannot read, discover or fetch demo rows';
end;
$$;
