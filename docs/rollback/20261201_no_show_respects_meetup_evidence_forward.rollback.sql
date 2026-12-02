-- Rollback for 20261201120000_no_show_respects_meetup_evidence_forward.sql. NOT a migration. Run by hand only after review.
-- On staging this also undoes the original 20261128110000 application: both define the same two functions.
-- Restores the 20261128100000 no-show job (refund at start + grace, ignoring confirmations) and removes the member's
-- early meetup confirmation. Confirmations already recorded stay in booking_completion_confirmations (the settle job
-- still treats them as evidence), so nothing financial is lost by rolling back.
drop function if exists public.booking_confirm_meetup(uuid);

-- System-wide no-show refunds (booking_jobs integration secret, run by the API every minute).
create or replace function public.booking_jobs_no_show(p_secret text, p_limit int default 200)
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

