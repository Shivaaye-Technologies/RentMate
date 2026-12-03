-- Rollback for 20261203110000_companion_withdrawals.sql. NOT a migration. Run by hand only after review.
-- Removes withdrawals and payout accounts. Assumes no withdrawal holds a reservation (no reserved earnings): release or
-- settle every open withdrawal first, or the companion earnings ledger keeps reserved balances with no request behind
-- them. Earnings ledger entries already written stay (they are append-only history).
drop function if exists public.admin_withdrawal_reconciliation();
drop function if exists public.admin_resolve_withdrawal(uuid, text, text);
drop function if exists public.payouts_record_event(text, text, text, text, text, text, uuid, text);
drop function if exists public.payouts_mark_retry(text, uuid, text);
drop function if exists public.payouts_mark_submitted(text, uuid, text);
drop function if exists public.payouts_claim(text, int);
drop function if exists public.admin_set_payout_rate(int, text);
drop function if exists public.admin_set_payout_sandbox(boolean, int, int);
drop function if exists public.admin_payout_settings();
drop function if exists public.admin_list_withdrawals(text);
drop function if exists public.admin_decide_withdrawal(uuid, boolean, text);
drop function if exists public.cancel_withdrawal(uuid);
drop function if exists public.request_withdrawal(bigint, text);
drop function if exists public.my_withdrawal_status();
drop function if exists private.release_withdrawal(public.withdrawal_requests, text, text, uuid);
drop function if exists private.withdrawal_blockers(uuid);
drop function if exists private.withdrawable_tokens(uuid);
drop function if exists private.withdrawal_event(uuid, text, text, uuid);
drop table if exists private.payout_webhook_events;
drop table if exists public.withdrawal_events;
drop table if exists public.withdrawal_requests;
drop table if exists private.payout_accounts;
drop table if exists public.payout_settings;
