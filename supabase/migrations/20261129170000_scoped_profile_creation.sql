-- Create the signed-in member's onboarding profile using only the caller's existing
-- column-level INSERT privileges and the existing profiles INSERT RLS policy.
-- SECURITY INVOKER is intentional: the function must not bypass RLS.
-- INSERT-only avoids PostgREST upsert's table-wide SELECT requirement and cannot
-- update a pre-existing profile or expose private profile columns.

create or replace function public.create_my_profile(p_profile jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  p public.profiles;
  allowed constant text[] := array[
    'id', 'display_name', 'age', 'bio', 'interests', 'looking_for',
    'age_min', 'age_max', 'gender', 'show_me', 'height_cm', 'job',
    'education', 'exercise', 'smoking', 'children', 'city',
    'neighbourhoods', 'favourite_places', 'prompts'
  ];
begin
  if me is null then
    raise exception 'Please sign in.' using errcode = '28000';
  end if;
  if p_profile is null or jsonb_typeof(p_profile) <> 'object' then
    raise exception 'Invalid profile data.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_profile) as k(key)
    where not (key = any(allowed))
  ) then
    raise exception 'Profile contains fields that cannot be set here.' using errcode = '22023';
  end if;

  p := jsonb_populate_record(null::public.profiles, p_profile);
  if p.id is distinct from me then
    raise exception 'You can only create your own profile.' using errcode = '42501';
  end if;
  if p.display_name is null or p.age is null or p.looking_for is null
     or p.age_min is null or p.age_max is null then
    raise exception 'Complete the required profile fields.' using errcode = '22023';
  end if;

  insert into public.profiles (
    id, display_name, age, bio, interests, looking_for, age_min, age_max,
    gender, show_me, height_cm, job, education, exercise, smoking, children,
    city, neighbourhoods, favourite_places, prompts
  ) values (
    p.id, p.display_name, p.age, coalesce(p.bio, ''), coalesce(p.interests, '{}'::text[]),
    p.looking_for, p.age_min, p.age_max, p.gender, p.show_me, p.height_cm, p.job,
    p.education, p.exercise, p.smoking, p.children, p.city,
    coalesce(p.neighbourhoods, '{}'::text[]), coalesce(p.favourite_places, '{}'::text[]),
    coalesce(p.prompts, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.create_my_profile(jsonb) from public, anon;
grant execute on function public.create_my_profile(jsonb) to authenticated;
