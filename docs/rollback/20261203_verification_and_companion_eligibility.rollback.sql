-- Rollback for 20261203090000_verification_and_companion_eligibility.sql. NOT a migration. Run by hand only after
-- review. Removes stored verification results and companion eligibility rules. Assumes no notifications of the four
-- new kinds and no 'discovery', 'verification', 'payouts' or 'payments' secrets exist yet (true before launch);
-- otherwise the constraints below will refuse until those rows are archived.
drop function if exists public.admin_set_premium_rule(boolean, text, int);
drop function if exists public.admin_set_verification_enforced(boolean, text);
drop function if exists public.admin_verification_settings();
drop function if exists public.admin_user_verification(uuid);
drop function if exists public.admin_record_verification(uuid, text, text, text, boolean, text, text);
drop function if exists public.verification_record_result(text, text, uuid, text, text, text, text, boolean, text, text,
                                                          timestamptz);
drop function if exists private.record_verification(text, uuid, text, text, text, text, boolean, text, text, timestamptz,
                                                    text, uuid, text);
drop function if exists public.companions_bookable(uuid[]);
drop function if exists public.my_companion_eligibility();
drop function if exists public.my_verification_status();

drop trigger if exists b_require_verification on public.likes;
drop trigger if exists b_require_verification on public.messages;
drop trigger if exists b_booking_eligibility on public.bookings;
drop trigger if exists b_companion_verification on public.companion_profiles;
drop trigger if exists b_companion_verification on public.companion_services;
drop trigger if exists b_companion_verification on public.companion_availability;
drop function if exists private.enforce_member_verification();
drop function if exists private.enforce_booking_eligibility();
drop function if exists private.enforce_companion_verification();

drop function if exists private.require_companion_bookable(uuid);
drop function if exists private.companion_bookable(uuid);
drop function if exists private.companion_blockers(uuid);
drop function if exists private.companion_premium_ok(uuid);
drop function if exists private.require_verified(uuid, boolean, text);
drop function if exists private.missing_verifications(uuid, boolean);
drop function if exists private.is_verified(uuid, text);
drop function if exists private.verification_enforced();

drop table if exists private.user_verification_events;
drop table if exists private.user_verifications;
drop table if exists public.verification_settings;
alter table public.companion_profiles drop column if exists first_approved_at;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'booking_requested', 'booking_pending', 'booking_accepted', 'booking_rejected', 'booking_cancelled',
  'booking_completed', 'booking_disputed', 'dispute_resolved', 'review_received', 'companion_reviewed',
  'account_suspended', 'account_restored', 'appeal_decided', 'booking_checked_in', 'booking_under_review',
  'booking_no_show', 'booking_place'));
alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs', 'places'));
