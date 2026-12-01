-- Rollback for 20261128140000_profiles_read_scope.sql. NOT a migration. Run by hand only after review.
-- Restores the previous read policy exactly ("profiles readable unless blocked", from 20261023101049) and removes
-- public.profile_names and private.can_read_profile. No data is changed.
-- WARNING: after this, any signed-in member can again read the granted columns of every profile that has not blocked
-- them, including paused profiles, and can skip the free discovery limit. Roll forward as soon as possible.
-- The web app's namesFor never reads the table: without profile_names it shows placeholders ("Member", "Companion").
drop function if exists public.profile_names(uuid[]);

drop policy if exists "profiles readable by relationship" on public.profiles;
create policy "profiles readable unless blocked" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or not private.blocked_either(id));

drop function if exists private.can_read_profile(uuid);
