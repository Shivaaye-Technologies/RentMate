-- Rollback for supabase/migrations/20261218090000_financial_records_survive_deletion.sql. Run by hand as the owner.
--
-- Restores the schema exactly as it was: the foreign keys from the token wallet and ledger (cascade) and from the
-- financial transaction snapshots (set null) to their accounts, the original ledger guard (which let a profile cascade
-- remove ledger rows), the original private.notify, and no closure records, deletion check, posting counter or triggers.
-- It also gives back exactly the TRUNCATE grants the migration revoked on financial tables (as it recorded them) and
-- removes the TRUNCATE guards.
--
-- It refuses to run once any account has been deleted under the migration (a closure record exists, or a wallet,
-- ledger or snapshot row belongs to no account): putting the foreign keys back would require erasing or rewriting
-- those financial records, which this rollback never does. Resolve that with finance and legal first.
begin;

do $$
begin
  if exists (select 1 from private.closed_accounts)
     or exists (select 1 from public.token_wallets w where not exists (select 1 from public.profiles p where p.id = w.user_id))
     or exists (select 1 from public.token_ledger l where not exists (select 1 from public.profiles p where p.id = l.user_id))
     or exists (select 1 from public.financial_transaction_snapshots s
                where s.user_id is not null and not exists (select 1 from auth.users u where u.id = s.user_id))
  then
    raise exception 'Accounts were deleted while financial records were kept; restoring the foreign keys would erase '
      'or rewrite them. Rollback refused.' using errcode = '55000';
  end if;
end $$;

-- private.notify exactly as 20261119090000_marketplace defined it.
create or replace function private.notify(p_user uuid, p_kind text, p_title text, p_body text, p_booking uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, kind, title, body, booking_id)
  select p_user, p_kind, p_title, coalesce(p_body, ''), p_booking where p_user is not null;
$$;

drop function public.admin_closed_accounts(int);
-- TRUNCATE protection on financial records: give back exactly the TRUNCATE grants the migration recorded and revoked,
-- then remove the guards.
do $$
declare
  g record;
  t text;
begin
  for g in select table_name, grantee from private.revoked_truncate_grants loop
    execute format('grant truncate on %s to %s', g.table_name, g.grantee);
  end loop;
  foreach t in array array[
    'public.booking_settlement_reversals', 'public.booking_token_hold_events', 'public.booking_token_holds',
    'public.creator_booking_earnings', 'public.creator_earnings_accounts', 'public.creator_earnings_ledger',
    'public.financial_transaction_snapshots', 'public.gift_reversals', 'public.gift_sends', 'public.payment_orders',
    'public.payment_resolutions', 'public.platform_commission_entries', 'public.platform_revenue_ledger',
    'public.store_purchase_events', 'public.store_purchases', 'public.token_wallets',
    'public.transactions', 'public.withdrawal_events', 'public.withdrawal_requests',
    'public.booking_token_quotes', 'public.call_sessions', 'public.financial_config_approvals',
    'public.financial_config_versions',
    'private.closed_accounts', 'private.payment_webhook_events', 'private.payout_webhook_events'] loop
    execute format('drop trigger financial_records_no_truncate on %s', t);
  end loop;
end $$;
drop function private.financial_records_no_truncate();
drop table private.revoked_truncate_grants;

drop trigger count_post_closure on public.creator_earnings_ledger;
drop trigger count_post_closure on public.token_ledger;
drop function private.count_post_closure_posting();
drop trigger keep_books_on_delete on public.profiles;
drop function private.profile_deletion_keeps_books();
drop function public.my_account_deletion_blockers();
drop function private.account_deletion_blockers(uuid);
drop table private.closed_accounts;

drop trigger ledger_no_truncate on public.token_ledger;
-- private.ledger_is_append_only exactly as 20261120100000_token_wallet defined it.
create or replace function private.ledger_is_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' or pg_trigger_depth() = 1 then
    raise exception 'The token ledger is append-only.' using errcode = '42501';
  end if;
  return old;
end;
$$;

comment on column public.token_wallets.user_id is null;
comment on column public.token_ledger.user_id is null;
comment on column public.financial_transaction_snapshots.user_id is null;
alter table public.token_wallets
  add constraint token_wallets_user_id_fkey foreign key (user_id) references public.profiles (id) on delete cascade;
alter table public.token_ledger
  add constraint token_ledger_user_id_fkey foreign key (user_id) references public.profiles (id) on delete cascade;
alter table public.financial_transaction_snapshots
  add constraint financial_transaction_snapshots_user_id_fkey foreign key (user_id) references auth.users (id)
  on delete set null;

commit;
