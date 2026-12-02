-- Google Maps Platform Service Specific Terms (Places API, section 14.3, checked 2026-12-01; page last modified
-- 2026-10-15): latitude and longitude from the Places API may be cached for up to 30 consecutive calendar days, then
-- must be deleted. Place IDs may be kept indefinitely. Fixes 20261201100000, which cleared coordinates 30 days after
-- the booking ENDED; a booking made 40 days ahead would have kept them for 70 days.
--
-- Coordinates now carry the time Google returned them (the proposal's creation time) and are cleared 30 days after
-- that, whatever the booking's date. The app re-reads the place from Google (by place ID) to draw the map when the
-- stored coordinates have been cleared, without saving them again.

alter table public.bookings add column meeting_coords_cached_at timestamptz;

create or replace function private.apply_booking_place(p_booking uuid, p public.booking_place_proposals)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.bookings set
    meeting_place_kind = p.kind,
    meeting_place_id = p.place_id,
    meeting_place_name = p.name,
    meeting_place_address = p.address,
    meeting_lat = case when p.created_at > now() - interval '30 days' then p.lat end,
    meeting_lng = case when p.created_at > now() - interval '30 days' then p.lng end,
    meeting_coords_cached_at = case when p.lat is not null and p.created_at > now() - interval '30 days'
      then p.created_at end,
    meeting_place_type = p.place_type,
    meeting_point = left(p.name || coalesce(', ' || p.address, ''), 120),
    meeting_place_set_at = now(),
    meeting_place_confirmed_at = case when status in ('accepted', 'completed') then now() end
  where id = p_booking;
$$;
revoke execute on function private.apply_booking_place(uuid, public.booking_place_proposals) from public, anon, authenticated;

-- Coordinates already saved by 20261201100000 count from when the place was set.
update public.bookings set meeting_coords_cached_at = meeting_place_set_at
  where meeting_lat is not null and meeting_coords_cached_at is null;

create or replace function public.booking_jobs_purge_place_coordinates(p_secret text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare n int; m int;
begin
  if not private.integration_secret_ok('booking_jobs', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  update public.bookings set meeting_lat = null, meeting_lng = null, meeting_coords_cached_at = null
    where meeting_lat is not null
      and coalesce(meeting_coords_cached_at, meeting_place_set_at, created_at) <= now() - interval '30 days';
  get diagnostics n = row_count;
  update public.booking_place_proposals set lat = null, lng = null
    where lat is not null and created_at <= now() - interval '30 days';
  get diagnostics m = row_count;
  insert into private.booking_job_runs (job, affected) values ('place_purge', n + m);
  return n + m;
end;
$$;
revoke execute on function public.booking_jobs_purge_place_coordinates(text) from public;
grant execute on function public.booking_jobs_purge_place_coordinates(text) to anon, authenticated;
