-- Rollback for 20261201100000_booking_meeting_place.sql and 20261201110000_meeting_place_coordinate_retention.sql. NOT a migration. Run by hand only after review.
-- Removes Google meeting places from bookings (the free-text meeting_point stays). Assumes no 'booking_place'
-- notifications, 'place_purge' job runs or 'places' secret exist yet (true before launch); otherwise the constraints
-- below will refuse until those rows are archived.
drop function if exists public.booking_jobs_purge_place_coordinates(text);
drop trigger if exists booking_place_confirm on public.bookings;
drop function if exists private.confirm_booking_place();
drop function if exists public.booking_answer_place(uuid, text);
drop function if exists public.booking_propose_place(text, uuid, text, text, text, text, numeric, numeric, text);
drop function if exists private.apply_booking_place(uuid, public.booking_place_proposals);
drop table if exists public.booking_place_events;
drop function if exists private.block_place_event_changes();
drop table if exists public.booking_place_proposals;

alter table private.booking_job_runs drop constraint booking_job_runs_job_check;
alter table private.booking_job_runs add constraint booking_job_runs_job_check
  check (job in ('expire', 'settle', 'review', 'no_show'));
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'booking_requested', 'booking_pending', 'booking_accepted', 'booking_rejected', 'booking_cancelled',
  'booking_completed', 'booking_disputed', 'dispute_resolved', 'review_received', 'companion_reviewed',
  'account_suspended', 'account_restored', 'appeal_decided', 'booking_checked_in', 'booking_under_review',
  'booking_no_show'));

alter table public.bookings
  drop constraint bookings_meeting_place_shape,
  drop column meeting_coords_cached_at,
  drop column meeting_place_confirmed_at,
  drop column meeting_place_set_at,
  drop column meeting_place_type,
  drop column meeting_lng,
  drop column meeting_lat,
  drop column meeting_place_address,
  drop column meeting_place_name,
  drop column meeting_place_id,
  drop column meeting_place_kind;

alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs'));
