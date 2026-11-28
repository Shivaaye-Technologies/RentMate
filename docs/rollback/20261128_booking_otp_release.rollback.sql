-- Rollback for 20261128100000_booking_otp_release.sql. NOT a migration. Run by hand only after review.
-- Restores the 24-hour post-meetup settlement and removes automatic no-show refunds. Assumes no 'booking_no_show'
-- notifications or 'no_show' job runs exist yet (true in sandbox); otherwise the constraints below will refuse.
drop function if exists public.admin_set_booking_release_rules(boolean, boolean, int);
drop function if exists public.booking_jobs_no_show(text, int);

create or replace function private.checkin_window_open(bk public.bookings)
returns boolean
language sql
stable
set search_path = ''
as $$
  select bk.status = 'accepted' and now() >= bk.starts_at - interval '30 minutes' and now() <= bk.ends_at;
$$;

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
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null or bk.companion_id is distinct from me then
    raise exception 'Booking not found.' using errcode = '42501';
  end if;
  if bk.checked_in_at is not null then
    return true;
  end if;
  if not private.checkin_window_open(bk) then
    raise exception 'Check-in opens 30 minutes before the booking and closes when it ends.' using errcode = 'P0001';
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
  perform private.booking_system_message(p_booking, 'Meetup check-in confirmed.');
  perform private.notify(bk.member_id, 'booking_checked_in', 'Meetup checked in',
    format('%s · %s', bk.service_title, bk.reference), p_booking);
  return true;
end;
$$;

alter table private.booking_job_runs drop constraint booking_job_runs_job_check;
alter table private.booking_job_runs add constraint booking_job_runs_job_check
  check (job in ('expire', 'settle', 'review'));
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'booking_requested', 'booking_pending', 'booking_accepted', 'booking_rejected', 'booking_cancelled',
  'booking_completed', 'booking_disputed', 'dispute_resolved', 'review_received', 'companion_reviewed',
  'account_suspended', 'account_restored', 'appeal_decided', 'booking_checked_in', 'booking_under_review'));

alter table public.booking_token_settings
  drop column no_show_grace_minutes,
  drop column no_show_refund,
  drop column release_on_checkin;
