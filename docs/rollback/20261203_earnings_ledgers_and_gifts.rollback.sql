-- Rollback for 20261203100000_earnings_ledgers_and_gifts.sql. NOT a migration. Run by hand only after review.
-- Removes the companion earnings ledger, the platform revenue ledger and gifts. Booking settlement records
-- (creator_booking_earnings, platform_commission_entries, booking_settlement_reversals) are untouched. Assumes no
-- gifts were sent and no 'gift_purchase'/'gift_refund' token entries exist (true while gifts stay in the sandbox);
-- otherwise the token ledger constraint below will refuse until those rows are archived.
drop function if exists public.admin_ledger_reconciliation();
drop function if exists public.my_earnings_summary();
drop function if exists public.admin_reverse_gift(uuid, text);
drop function if exists public.admin_list_gift_versions();
drop function if exists public.admin_decide_gift(bigint, boolean, text);
drop function if exists public.admin_propose_gift(text, text, int, numeric, boolean, timestamptz, text);
drop function if exists public.admin_set_gift_sandbox(boolean, int, int);
drop function if exists public.gift_catalog();
drop function if exists public.send_gift(text, uuid, text, uuid, text);
drop function if exists private.gift_context_ok(uuid, uuid, text, uuid);
drop table if exists public.gift_reversals;
drop table if exists public.gift_sends;
drop function if exists private.current_gift(text);
drop table if exists public.gift_catalog_versions;
drop function if exists private.gift_version_rules();
drop table if exists public.gift_settings;

drop trigger if exists to_ledgers on public.creator_booking_earnings;
drop trigger if exists to_ledgers on public.platform_commission_entries;
drop trigger if exists to_ledgers on public.booking_settlement_reversals;
drop function if exists private.booking_earnings_to_ledgers();
drop function if exists private.revenue_post(text, text, bigint, text);
drop function if exists private.earnings_post(uuid, bigint, bigint, bigint, text, text, text, text, uuid);
drop table if exists public.platform_revenue_ledger;
drop table if exists public.creator_earnings_ledger;
drop table if exists public.creator_earnings_accounts;

alter table public.token_ledger drop constraint token_ledger_reason_check;
alter table public.token_ledger add constraint token_ledger_reason_check check (reason in (
  'registration_bonus', 'like', 'message', 'voice_call', 'video_call', 'admin_adjustment', 'refund',
  'booking_hold', 'booking_refund', 'sandbox_grant', 'token_purchase', 'purchase_reversal'));
