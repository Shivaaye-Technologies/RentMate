begin;

insert into auth.users (id, email, aud, role, instance_id) values
  ('00000000-0000-4000-8000-000000000021', 'ordinary@demo-retired.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-4000-8000-000000000022', 'fictional@demo-retired.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

insert into public.profiles (id, display_name, age, interests, looking_for, age_min, age_max, lat, lng, is_demo)
values
  ('00000000-0000-4000-8000-000000000021', 'Ordinary member', 28, '{music}', 'relationship', 18, 45, 28.61, 77.21, false),
  ('00000000-0000-4000-8000-000000000022', 'Retired fictional profile', 28, '{music}', 'relationship', 18, 45, 28.61, 77.21, true);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000021","role":"authenticated"}',
  true
);

do $$
declare
  tester_count integer;
  visible_count integer;
  liked boolean := false;
begin
  select count(*) into tester_count
  from public.profiles
  where is_tester;

  if tester_count <> 0 then
    raise exception 'Retired tester accounts remain: %', tester_count;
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

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_no_demo_testers'
  ) then
    raise exception 'Tester access is not permanently disabled';
  end if;

  select count(*) into visible_count
  from public.profiles
  where id = '00000000-0000-4000-8000-000000000022';

  if visible_count <> 0 then
    raise exception 'Ordinary account can read a retired demo profile';
  end if;

  select count(*) into visible_count
  from public.discover_profiles()
  where id = '00000000-0000-4000-8000-000000000022';

  if visible_count <> 0 then
    raise exception 'Ordinary account can discover a retired demo profile';
  end if;

  begin
    insert into public.likes (liker_id, liked_id)
    values ('00000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000022');
    liked := true;
  exception when others then
    liked := false;
  end;

  if liked then
    raise exception 'Ordinary account can like a retired demo profile';
  end if;

  raise exception 'ROLLED BACK. RESULTS: ok no tester accounts; ok demo profile RPCs removed; ok simulated social triggers removed; ok tester grants blocked; ok ordinary member cannot read or discover demo rows; ok ordinary member cannot like demo rows';
end;
$$;

rollback;
