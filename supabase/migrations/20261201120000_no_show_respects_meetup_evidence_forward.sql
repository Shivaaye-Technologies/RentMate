-- Forward re-application of 20261128110000_no_show_respects_meetup_evidence, which was applied to staging
-- (RentMate-staging, 2026-11-28 19:14 UTC) but never committed to any branch. Recovered byte-for-byte from staging
-- (statements md5 69bfdaa47beea0db15a8fcca3dd5e2dc); see RENTMATE_MIGRATION_RECONCILIATION.md.
--
-- This file is that migration with one change: `create function` -> `create or replace function` for
-- booking_confirm_meetup, so it is idempotent:
--   * on staging, which already has it, it re-creates identical definitions and grants (a no-op);
--   * on a database that never had it, it installs the same behaviour staging has.
-- Do NOT also add a 20261128110000 file: staging's existing row for that name has no file in git by design.
--
-- Original description follows.
--
-- No-show refunds respect meetup evidence (sandbox token bookings). Append-only. Fixes 20261128100000, where the
-- no-show job refunded every accepted booking without an OTP at start + grace, even when the member had confirmed
-- that the meetup happened, and before a member of a booking longer than the grace window could confirm at all
-- (booking_complete only opens once the booking has ended).
--
-- 1. booking_confirm_meetup: the member can confirm "we met" from the start time (no need to wait for the end).
--    It records the same evidence booking_complete records (booking_completion_confirmations); the settle job then
--    completes the booking after the dispute window, unless someone disputes. It never moves tokens by itself.
-- 2. booking_jobs_no_show refunds only when, under the booking's row lock, all of these still hold:
--      status accepted, hold held (frozen or disputed holds wait for a moderator), no OTP check-in,
--      no confirmation from either side, and both the grace window and the booking itself have ended.
--    A member confirmation: never refunded (the settle job completes it later).
--    A companion-only confirmation: frozen for a moderator instead of refunded (a claim, not proof).
-- 3. The OTP check-in window is unchanged (it closes at start + grace, or the end if sooner), so OTP release and the
--    no-show refund can never both apply: the refund needs the window closed and both take the booking's row lock.

create or replace function public.booking_confirm_meetup(p_booking uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  bk public.bookings;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null or bk.member_id is distinct from me then
    raise exception 'Booking not found.' using errcode = '42501';
  end if;
  if bk.status <> 'accepted' then
    raise exception 'Only an accepted booking can be confirmed.' using errcode = 'P0001';
  end if;
  if now() < bk.starts_at then
    raise exception 'You can confirm the meetup once it has started.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.booking_token_holds h where h.booking_id = p_booking) then
    raise exception 'Use Complete for bookings without tokens.' using errcode = 'P0001';
  end if;
  insert into public.booking_completion_confirmations (booking_id, user_id) values (p_booking, me)
  on conflict do nothing;
  if found then
    perform private.booking_log(p_booking, 'accepted', 'accepted', 'Member confirmed the meetup happened');
    perform private.booking_system_message(p_booking,
      'The member confirmed the meetup happened. The tokens stay held and go to the companion after the review window, unless someone disputes.');
  end if;
end;
$$;
revoke execute on function public.booking_confirm_meetup(uuid) from public, anon;
grant execute on function public.booking_confirm_meetup(uuid) to authenticated;

create or replace function public.booking_jobs_no_show(p_secret text, p_limit int default 200)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.booking_token_settings;
  bk record;
  cur public.bookings;
  member_ok boolean;
  companion_ok boolean;
  n int := 0;
  n_review int := 0;
begin
  if not private.integration_secret_ok('booking_jobs', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into s from public.booking_token_settings where id = 1;
  if not coalesce(s.no_show_refund, false) then return 0; end if;
  for bk in
    select b.id
    from public.bookings b
    join public.booking_token_holds h on h.booking_id = b.id
    where b.status = 'accepted' and h.status = 'held' and b.checked_in_at is null
      and now() > greatest(b.ends_at, b.starts_at + make_interval(mins => s.no_show_grace_minutes))
    order by b.starts_at
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)
    for update of b skip locked
  loop
    -- Re-read under the lock with this statement's fresh snapshot: a check-in, confirmation or dispute committed
    -- after the loop's query started must win over the refund.
    select * into cur from public.bookings where id = bk.id;
    continue when cur.status <> 'accepted' or cur.checked_in_at is not null;
    continue when not exists (select 1 from public.booking_token_holds h where h.booking_id = bk.id and h.status = 'held');
    select exists (select 1 from public.booking_completion_confirmations c
                   where c.booking_id = bk.id and c.user_id = cur.member_id),
           exists (select 1 from public.booking_completion_confirmations c
                   where c.booking_id = bk.id and c.user_id = cur.companion_id)
      into member_ok, companion_ok;
    -- The member says the meetup happened: never refund. The settle job completes it after the dispute window.
    continue when member_ok;
    if companion_ok then
      perform private.booking_hold_freeze(bk.id, 'No check-in code; only the companion confirmed the meetup');
      perform private.booking_system_message(bk.id,
        'No check-in code was entered and only the companion confirmed the meetup, so a moderator will review this booking before any tokens move.');
      perform private.notify(cur.member_id, 'booking_under_review', 'Booking under review',
        format('%s · %s', cur.service_title, cur.reference), bk.id);
      perform private.notify(cur.companion_id, 'booking_under_review', 'Booking under review',
        format('%s · %s', cur.service_title, cur.reference), bk.id);
      n_review := n_review + 1;
      continue;
    end if;
    -- The lifecycle trigger returns every held token to the member (idempotent refund key).
    update public.bookings set status = 'cancelled', updated_at = now() where id = bk.id;
    perform private.booking_log(bk.id, 'accepted', 'cancelled',
      format('No check-in code or confirmation by the end of the booking (no-show window %s minutes): tokens returned to the member',
             s.no_show_grace_minutes));
    perform private.booking_system_message(bk.id,
      'No check-in code was entered and nobody confirmed the meetup, so the booking was cancelled and the tokens went back to the member.');
    perform private.notify(cur.member_id, 'booking_no_show', 'Tokens returned to your wallet',
      format('%s · %s', cur.service_title, cur.reference), bk.id);
    perform private.notify(cur.companion_id, 'booking_no_show', 'Booking cancelled: no check-in',
      format('%s · %s', cur.service_title, cur.reference), bk.id);
    n := n + 1;
  end loop;
  if n > 0 then
    insert into private.booking_job_runs (job, affected) values ('no_show', n);
  end if;
  if n_review > 0 then
    insert into private.booking_job_runs (job, affected) values ('review', n_review);
  end if;
  return n;
end;
$$;
revoke execute on function public.booking_jobs_no_show(text, int) from public;
grant execute on function public.booking_jobs_no_show(text, int) to anon, authenticated;
