-- OTP release and automatic no-show refunds for token bookings (founder rule, sandbox). Append-only.
--
-- 1. Release on OTP: when the companion enters the member's 6-digit check-in code at the meetup, the booking
--    completes and the held tokens settle to the companion's pending earnings and platform commission straight away
--    (before: they waited for a 24-hour window after the booking ended).
-- 2. No OTP, no charge: if no code is entered within the grace window after the start (default 60 minutes,
--    30 to 180), the booking is cancelled as a no-show and every held token returns to the member automatically.
--    The check-in window closes at the same moment, so the two can never overlap.
-- 3. Protection for companions: a companion who met the member but was not shown the code can open a dispute
--    (booking_dispute is allowed once the start time has passed). A disputed booking is frozen for a moderator
--    instead of being refunded. After release, either side can still dispute for 7 days and a moderator can reverse
--    the settlement (20261126160000).
-- Both rules are admin switches (defaults on). Real-money spend stays locked off (live_spend_off).

alter table public.booking_token_settings
  add column release_on_checkin boolean not null default true,
  add column no_show_refund boolean not null default true,
  add column no_show_grace_minutes int not null default 60 check (no_show_grace_minutes between 30 and 180);

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'booking_requested', 'booking_pending', 'booking_accepted', 'booking_rejected', 'booking_cancelled',
  'booking_completed', 'booking_disputed', 'dispute_resolved', 'review_received', 'companion_reviewed',
  'account_suspended', 'account_restored', 'appeal_decided', 'booking_checked_in', 'booking_under_review',
  'booking_no_show'));

alter table private.booking_job_runs drop constraint booking_job_runs_job_check;
alter table private.booking_job_runs add constraint booking_job_runs_job_check
  check (job in ('expire', 'settle', 'review', 'no_show'));

-- When no-show refunds are on, check-in closes at the end of the grace window (or the booking's end, if sooner).
create or replace function private.checkin_window_open(bk public.bookings)
returns boolean
language sql
stable
set search_path = ''
as $$
  select bk.status = 'accepted'
     and now() >= bk.starts_at - interval '30 minutes'
     and now() <= case when coalesce(s.no_show_refund, false)
                       then least(bk.ends_at, bk.starts_at + make_interval(mins => s.no_show_grace_minutes))
                       else bk.ends_at end
  from (select 1) one
  left join public.booking_token_settings s on s.id = 1;
$$;
revoke execute on function private.checkin_window_open(public.bookings) from public, anon, authenticated;

-- Companion only. Same checks as before; a correct code now releases the held tokens immediately.
create or replace function public.booking_check_in(p_booking uuid, p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  bk public.bookings;
  c private.booking_checkin_codes;
  release boolean;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null or bk.companion_id is distinct from me then
    raise exception 'Booking not found.' using errcode = '42501';
  end if;
  if bk.checked_in_at is not null then
    return true;
  end if;
  if not private.checkin_window_open(bk) then
    raise exception 'The check-in code can only be entered from 30 minutes before the start until the check-in window closes.'
      using errcode = 'P0001';
  end if;
  if coalesce(p_code, '') !~ '^[0-9]{6}$' then
    raise exception 'Enter the 6-digit code from the member''s app.' using errcode = '22023';
  end if;
  select * into c from private.booking_checkin_codes where booking_id = p_booking for update;
  if c.booking_id is null or c.code_hash is null then
    raise exception 'Ask the member to open their check-in code first.' using errcode = 'P0001';
  end if;
  if c.attempts >= 5 then
    raise exception 'Too many wrong codes. Ask the member for a new code.' using errcode = 'P0001';
  end if;
  if c.code_hash <> private.checkin_hash(p_booking, p_code) then
    update private.booking_checkin_codes set attempts = attempts + 1 where booking_id = p_booking;
    return false;
  end if;
  update private.booking_checkin_codes set code_hash = null, used_at = now() where booking_id = p_booking;
  update public.bookings set checked_in_at = now(), updated_at = now() where id = p_booking;
  select coalesce(s.release_on_checkin, false) into release from public.booking_token_settings s where s.id = 1;
  if release and exists (select 1 from public.booking_token_holds h where h.booking_id = p_booking and h.status = 'held') then
    -- The lifecycle trigger settles the hold exactly once and posts the system message.
    update public.bookings set status = 'completed', completed_at = now(), updated_at = now() where id = p_booking;
    perform private.booking_log(p_booking, 'accepted', 'completed', 'Checked in with the member''s code: tokens released');
    perform private.booking_system_message(p_booking, 'Meetup checked in with the code. Tokens released to the companion.');
    perform private.notify(bk.member_id, 'booking_checked_in', 'Meetup checked in, tokens released',
      format('%s · %s', bk.service_title, bk.reference), p_booking);
    perform private.notify(bk.companion_id, 'booking_completed', 'Tokens released to your earnings',
      format('%s · %s', bk.service_title, bk.reference), p_booking);
  else
    perform private.booking_system_message(p_booking, 'Meetup check-in confirmed.');
    perform private.notify(bk.member_id, 'booking_checked_in', 'Meetup checked in',
      format('%s · %s', bk.service_title, bk.reference), p_booking);
  end if;
  return true;
end;
$$;
revoke execute on function public.booking_check_in(uuid, text) from public, anon;
grant execute on function public.booking_check_in(uuid, text) to authenticated;

-- System-wide no-show refunds (booking_jobs integration secret, run by the API every minute).
create function public.booking_jobs_no_show(p_secret text, p_limit int default 200)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.booking_token_settings;
  bk record;
  n int := 0;
begin
  if not private.integration_secret_ok('booking_jobs', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into s from public.booking_token_settings where id = 1;
  if not coalesce(s.no_show_refund, false) then return 0; end if;
  for bk in
    select b.id, b.member_id, b.companion_id, b.service_title, b.reference
    from public.bookings b
    join public.booking_token_holds h on h.booking_id = b.id
    where b.status = 'accepted' and h.status = 'held' and b.checked_in_at is null
      and now() > b.starts_at + make_interval(mins => s.no_show_grace_minutes)
    order by b.starts_at
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)
    for update of b skip locked
  loop
    -- The lifecycle trigger returns every held token to the member (idempotent refund key).
    update public.bookings set status = 'cancelled', updated_at = now() where id = bk.id;
    perform private.booking_log(bk.id, 'accepted', 'cancelled',
      format('No check-in code within %s minutes of the start: tokens returned to the member', s.no_show_grace_minutes));
    perform private.booking_system_message(bk.id,
      'No check-in code was entered in time, so the booking was cancelled and the tokens went back to the member.');
    perform private.notify(bk.member_id, 'booking_no_show', 'Tokens returned to your wallet',
      format('%s · %s', bk.service_title, bk.reference), bk.id);
    perform private.notify(bk.companion_id, 'booking_no_show', 'Booking cancelled: no check-in',
      format('%s · %s', bk.service_title, bk.reference), bk.id);
    n := n + 1;
  end loop;
  if n > 0 then
    insert into private.booking_job_runs (job, affected) values ('no_show', n);
  end if;
  return n;
end;
$$;
revoke execute on function public.booking_jobs_no_show(text, int) from public;
grant execute on function public.booking_jobs_no_show(text, int) to anon, authenticated;

-- Admins switch the rules and tune the grace window.
create function public.admin_set_booking_release_rules(p_release_on_checkin boolean, p_no_show_refund boolean,
                                                       p_grace_minutes int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('admin');
  if p_grace_minutes is null or p_grace_minutes not between 30 and 180 then
    raise exception 'The no-show window must be between 30 and 180 minutes.' using errcode = '22023';
  end if;
  update public.booking_token_settings
     set release_on_checkin = coalesce(p_release_on_checkin, release_on_checkin),
         no_show_refund = coalesce(p_no_show_refund, no_show_refund),
         no_show_grace_minutes = p_grace_minutes, updated_by = (select auth.uid()), updated_at = now()
   where id = 1;
  perform private.log_action('booking_release_rules_set', 'settings', 'booking_tokens',
    format('release_on_checkin=%s no_show_refund=%s grace=%s', p_release_on_checkin, p_no_show_refund, p_grace_minutes));
end;
$$;
revoke execute on function public.admin_set_booking_release_rules(boolean, boolean, int) from public, anon;
grant execute on function public.admin_set_booking_release_rules(boolean, boolean, int) to authenticated;
