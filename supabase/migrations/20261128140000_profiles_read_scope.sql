-- Profiles are readable directly only by people with a reason to see them (Round 5.3). Append-only.
--
-- Before this, "profiles readable unless blocked" let any signed-in member select the granted columns (name, age, bio,
-- interests, photo path, ...) of every profile that had not blocked them, including paused (hidden) profiles. A free
-- member could therefore skip the discovery limit, and read paused profiles, with GET /rest/v1/profiles.
--
-- Discovery itself never reads the table directly: it uses security-definer functions (private.people via
-- discover_profiles / profiles_by_ids / discover_candidates_for_api), so it is unaffected by this policy.
--
-- After this, a direct SELECT returns a profile row only when one of these holds:
--   * it is your own row (paused or not);
--   * you are a moderator or above (private.has_role('moderator'), which also requires MFA), and neither of you has
--     blocked the other: the same rows moderators could read before, kept for moderation;
--   * it is not paused, neither of you blocked the other, and you have a relationship with that person:
--     a like in either direction, a match, or a booking (as member or companion, any status).
-- The restrictive demo-isolation policy ("demo profiles only for testers") still applies on top of all of these.
--
-- Names for the marketplace (directory, shortlist, companion page, reviewers, bookings, market chat) come from
-- public.profile_names(ids), which returns only id and display_name, never any other column.

create function private.can_read_profile(p_other uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    p_other = (select auth.uid())
    or (
      not private.blocked_either(p_other)
      and (
        private.has_role('moderator')
        or (
          not exists (select 1 from public.profiles p where p.id = p_other and p.hidden)
          and (
            exists (select 1 from public.likes l
                    where (l.liker_id = (select auth.uid()) and l.liked_id = p_other)
                       or (l.liker_id = p_other and l.liked_id = (select auth.uid())))
            or exists (select 1 from public.matches m
                       where (m.user_a = (select auth.uid()) and m.user_b = p_other)
                          or (m.user_b = (select auth.uid()) and m.user_a = p_other))
            or exists (select 1 from public.bookings b
                       where (b.member_id = (select auth.uid()) and b.companion_id = p_other)
                          or (b.companion_id = (select auth.uid()) and b.member_id = p_other))
          )
        )
      )
    )
  );
$$;
revoke execute on function private.can_read_profile(uuid) from public, anon;
grant execute on function private.can_read_profile(uuid) to authenticated;

drop policy "profiles readable unless blocked" on public.profiles;
create policy "profiles readable by relationship" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.can_read_profile(id));

-- Display names for the marketplace. Only id and display_name, at most 200 ids per call, never for blocked people or
-- for demo profiles the caller may not see. A name is returned for:
--   * yourself, and anyone whose profile you may read (above);
--   * your booking and market-chat counterparts, even if they paused their dating profile (the booking stays real);
--   * listed companions (private.companion_visible) and reviewers of visible reviews, unless their profile is paused;
--   * people who reviewed you as a companion.
create function public.profile_names(p_ids uuid[])
returns table (id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.display_name
  from public.profiles p
  where (select auth.uid()) is not null
    and p.id = any ((coalesce(p_ids, '{}'::uuid[]))[1:200])
    and not private.hidden_demo(p.id)
    and (
      p.id = (select auth.uid())
      or (
        not private.blocked_either(p.id)
        and (
          private.can_read_profile(p.id)
          or exists (select 1 from public.bookings b
                     where (b.member_id = (select auth.uid()) and b.companion_id = p.id)
                        or (b.companion_id = (select auth.uid()) and b.member_id = p.id))
          or exists (select 1 from public.conversations c
                     where (c.member_id = (select auth.uid()) and c.companion_id = p.id)
                        or (c.companion_id = (select auth.uid()) and c.member_id = p.id))
          or exists (select 1 from public.reviews r
                     where r.reviewer_id = p.id and r.companion_id = (select auth.uid()))
          or (
            not p.hidden
            and (
              private.companion_visible(p.id)
              or exists (select 1 from public.reviews r
                         where r.reviewer_id = p.id and r.status = 'visible'
                           and private.companion_visible(r.companion_id))
            )
          )
        )
      )
    );
$$;
revoke execute on function public.profile_names(uuid[]) from public, anon;
grant execute on function public.profile_names(uuid[]) to authenticated;
