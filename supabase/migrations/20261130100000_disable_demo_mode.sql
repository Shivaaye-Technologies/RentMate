-- Retire all demo-mode access. Keep historical migrations and demo rows intact,
-- but prevent any account from seeing, liking, matching or receiving replies from them.
begin;

-- Tester status remains available only for isolated sandbox billing tests; it no longer
-- grants access to demo profiles or simulated social activity.
create or replace function private.hidden_demo(other uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (select 1 from public.profiles p where p.id = other and p.is_demo);
$function$;

-- private.people is SECURITY DEFINER, so it must explicitly exclude demo rows;
-- relying on the profiles RLS policy would not protect this function.
create or replace function private.people(p_ids uuid[], p_limit int)
returns table (
  id uuid,
  display_name text,
  age int,
  bio text,
  interests text[],
  looking_for text,
  age_min int,
  age_max int,
  photo_path text,
  verified boolean,
  created_at timestamptz,
  distance_km int,
  online boolean,
  gender text,
  height_cm smallint,
  job text,
  education text,
  exercise text,
  smoking text,
  children text,
  city text,
  neighbourhoods text[],
  favourite_places text[],
  prompts jsonb,
  photos text[]
)
language sql
stable
security definer
set search_path = ''
as $function$
  with me as (
    select (select auth.uid()) as uid, p.lat::float8 as lat, p.lng::float8 as lng
    from (select 1) one
    left join public.profiles p on p.id = (select auth.uid())
  )
  select
    p.id, p.display_name, p.age, p.bio, p.interests, p.looking_for, p.age_min, p.age_max,
    p.photo_path, p.verified, p.created_at,
    private.distance_bucket(me.lat, me.lng, p.lat::float8, p.lng::float8),
    p.last_seen_at > now() - interval '10 minutes',
    p.gender, p.height_cm, p.job, p.education, p.exercise, p.smoking, p.children, p.city,
    p.neighbourhoods, p.favourite_places, p.prompts, p.photos
  from public.profiles p
  cross join me
  where me.uid is not null
    and p.id <> me.uid
    and not p.is_demo
    and not private.blocked_either(p.id)
    and (
      (
        p_ids is null
        and not p.hidden
        and not exists (select 1 from public.likes l where l.liker_id = me.uid and l.liked_id = p.id)
        and not exists (select 1 from public.passes s where s.passer_id = me.uid and s.passed_id = p.id)
      )
      or (
        p_ids is not null
        and p.id = any (p_ids)
        and (
          exists (select 1 from public.likes l
                  where (l.liker_id = p.id and l.liked_id = me.uid) or (l.liker_id = me.uid and l.liked_id = p.id))
          or exists (select 1 from public.matches m
                     where (m.user_a = me.uid and m.user_b = p.id) or (m.user_b = me.uid and m.user_a = p.id))
        )
      )
    )
  order by p.last_seen_at desc
  limit least(greatest(coalesce(p_limit, 500), 1), 500);
$function$;

-- Retire the reserved demo-account bypass from age attestation as well.
-- Every newly created profile now requires the same attestation when the setting is enabled.
create or replace function private.profile_age_attestation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  born date;
  att_confirmed_at timestamptz;
  att_method text;
  years int;
  required boolean := false;
begin
  -- Dynamic lookup keeps this function safe if an older age-attestation migration is rolled back.
  if to_regclass('private.age_attestations') is not null then
    execute 'select birth_date, confirmed_at, method from private.age_attestations where user_id = $1'
      into born, att_confirmed_at, att_method using new.id;
  end if;
  if born is not null then
    years := private.age_on(born, current_date);
    if att_method <> 'self_declared' or att_confirmed_at is null or years < 18 then
      raise exception 'Your recorded date of birth cannot be used. Please contact support.' using errcode = 'P0001';
    end if;
    new.age := years;
    return new;
  end if;
  if to_regprocedure('private.age_attestation_required()') is not null then
    execute 'select private.age_attestation_required()' into required;
  end if;
  if tg_op = 'INSERT'
     and coalesce(required, false)
     and not exists (select 1 from public.profiles p where p.id = new.id) then
    raise exception 'Please confirm your date of birth before creating a profile.' using errcode = 'P0001';
  end if;
  return new;
end;
$function$;
revoke execute on function private.profile_age_attestation() from public;
drop function if exists private.is_reserved_demo_account(uuid);

-- Stop simulated social activity in the real likes/messages tables.
drop trigger if exists likes_demo_like_back on public.likes;
drop trigger if exists messages_demo_auto_reply on public.messages;
drop function if exists private.demo_like_back();
drop function if exists private.demo_auto_reply();

-- Remove public entry points before their private implementations.
drop function if exists public.demo_mode_profiles(integer);
drop function if exists private.demo_mode_profiles(integer);
drop function if exists public.demo_profile_ids();
drop function if exists private.demo_profile_ids();

comment on column public.profiles.is_demo is
  'Retired demo data marker. Demo profiles are never exposed to application users.';
comment on column public.profiles.is_tester is
  'Internal sandbox tester flag only. It does not grant access to demo profiles.';

commit;
