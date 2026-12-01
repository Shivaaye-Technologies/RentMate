-- Free discovery limit enforced by the database (Round 5.3). Append-only.
--
-- Before this, any signed-in member could call public.discover_profiles directly and receive up to 500 people, so the
-- API's free preview (6 people per view) could be skipped by calling the database instead of the API.
--
-- 1. public.discover_profiles: a member without an active, verified subscription (private.has_active_subscription)
--    now receives at most 6 people per call. Subscribers and admin-assigned testers keep the old limit (up to 500). Same signature and columns,
--    so existing callers keep working.
-- 2. public.discover_candidates_for_api(p_secret, p_limit): the full candidate list for the signed-in member, only
--    for the API, which presents the 'discovery' integration secret (the same narrow-capability pattern as
--    booking_jobs and play_billing; the API holds no privileged database key). The API then shows free members at
--    most 6 people per view (Home/Discover load, each Nearby ring, each Vibe) and sends nobody beyond that.
--    The caller is still the member (auth.uid()): blocks, hidden profiles, likes, passes and demo isolation apply.
-- Without the secret configured, the API falls back to discover_profiles and so still never sends more than 6.

alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs', 'discovery'));

create or replace function public.discover_profiles(p_limit int default 500)
returns table (
  id uuid, display_name text, age int, bio text, interests text[], looking_for text,
  age_min int, age_max int, photo_path text, verified boolean, created_at timestamptz,
  distance_km int, online boolean, gender text, height_cm smallint, job text, education text,
  exercise text, smoking text, children text, city text, neighbourhoods text[],
  favourite_places text[], prompts jsonb, photos text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  n int := least(greatest(coalesce(p_limit, 500), 1), 500);
begin
  if me is null then
    return;
  end if;
  -- Free members: at most 6 people per request (matches FREE_PREVIEW_LIMIT in apps/api/src/preview.ts).
  -- Testers (set by admins only; members cannot make themselves testers) keep the full list for demo QA.
  if not private.has_active_subscription(me) and not private.is_tester() then
    n := least(n, 6);
  end if;
  return query select * from private.people(null, n);
end;
$$;
revoke execute on function public.discover_profiles(int) from public, anon;
grant execute on function public.discover_profiles(int) to authenticated;

create function public.discover_candidates_for_api(p_secret text, p_limit int default 500)
returns table (
  id uuid, display_name text, age int, bio text, interests text[], looking_for text,
  age_min int, age_max int, photo_path text, verified boolean, created_at timestamptz,
  distance_km int, online boolean, gender text, height_cm smallint, job text, education text,
  exercise text, smoking text, children text, city text, neighbourhoods text[],
  favourite_places text[], prompts jsonb, photos text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.integration_secret_ok('discovery', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if (select auth.uid()) is null then
    return;
  end if;
  return query select * from private.people(null, least(greatest(coalesce(p_limit, 500), 1), 500));
end;
$$;
revoke execute on function public.discover_candidates_for_api(text, int) from public, anon;
-- Signed-in members only (the API calls it with the member's own token); the secret is the guard.
grant execute on function public.discover_candidates_for_api(text, int) to authenticated;
