begin;

do $$
declare
  tester_count integer;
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

  raise exception 'ROLLED BACK. RESULTS: ok no tester accounts; ok demo profile RPCs removed; ok simulated social triggers removed; ok tester grants blocked';
end;
$$;

rollback;
