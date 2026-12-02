-- Rollback for 20261203120000_web_token_payments.sql. NOT a migration. Run by hand only after review.
-- Removes web token orders. Assumes no 'web_token_order' snapshots exist (true while purchases stay in testing);
-- otherwise the snapshot constraint below will refuse until those rows are archived. Token ledger entries already
-- written stay (append-only history).
drop function if exists public.admin_payment_reconciliation();
drop function if exists public.admin_list_payment_orders(text);
drop function if exists public.admin_set_payment_sandbox(boolean);
drop function if exists public.payments_record_event(text, text, text, text, text, bigint, text);
drop function if exists public.payments_attach_provider_order(text, uuid, text);
drop function if exists public.payments_order_for_provider(text, uuid, uuid);
drop function if exists public.payment_create_order(text, text);
drop function if exists public.payment_packages();
drop table if exists private.payment_webhook_events;
drop table if exists public.payment_orders;
drop function if exists private.active_financial_config(text);
drop table if exists public.payment_settings;
alter table public.financial_transaction_snapshots drop constraint financial_transaction_snapshots_source_type_check;
alter table public.financial_transaction_snapshots add constraint financial_transaction_snapshots_source_type_check
  check (source_type in ('token_purchase', 'refund', 'earning', 'adjustment'));
