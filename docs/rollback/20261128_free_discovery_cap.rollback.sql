-- Rollback for 20261128130000_free_discovery_cap.sql. NOT a migration. Run by hand only after review.
-- Restores public.discover_profiles exactly as 20261024090000 defined it (up to 500 people for every member) and
-- removes the API-only candidate function and the 'discovery' integration secret. After this the free limit is
-- enforced by the API only, and a direct database call can again return everyone: roll forward as soon as possible.
drop function if exists public.discover_candidates_for_api(text, int);

create or replace function public.discover_profiles(p_limit int default 500)
returns table (
  id uuid, display_name text, age int, bio text, interests text[], looking_for text,
  age_min int, age_max int, photo_path text, verified boolean, created_at timestamptz,
  distance_km int, online boolean, gender text, height_cm smallint, job text, education text,
  exercise text, smoking text, children text, city text, neighbourhoods text[],
  favourite_places text[], prompts jsonb, photos text[]
)
language sql stable security invoker set search_path = ''
as $$ select * from private.people(null, p_limit); $$;
revoke execute on function public.discover_profiles(int) from public, anon;
grant execute on function public.discover_profiles(int) to authenticated;

delete from private.integration_secrets where name = 'discovery';
alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs'));
