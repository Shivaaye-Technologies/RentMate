-- Financial records survive account deletion (phase 4, launch blocker 6).
--
-- Before this migration, deleting an account cascaded through public.profiles and erased the member's token wallet
-- and every token ledger row, purchases and refunds included. Accounts with a web token order could not be deleted at
-- all: public.financial_transaction_snapshots (immutable) nulled its user_id on delete, which its own guard refused.
-- Payment orders, store purchases, booking token holds, creator earnings, withdrawals and platform revenue already keep
-- their rows with no foreign key. This migration:
--   * drops the foreign keys token_wallets_user_id_fkey, token_ledger_user_id_fkey (both cascaded) and
--     financial_transaction_snapshots_user_id_fkey (set null, refused by the snapshot guard). These rows hold only
--     the pseudonymous account id and amounts, no profile data, so deleting the profile still removes the person's
--     personal data while the books stay complete;
--   * makes the token ledger strictly append-only: no update, delete or truncate by any role, cascade or not;
--   * stops TRUNCATE on every financial table (wallets, ledgers, holds, quotes, earnings, payments, purchases,
--     withdrawals, snapshots, reversals, unbilled call sessions, financial configuration versions and approvals,
--     closure records, payment and payout webhook events): the API roles lose the privilege and a
--     statement guard stops it for every role, the owner included;
--   * refuses to delete an account while money is in flight for it: a booking token hold still held or frozen (as
--     member or companion), a disputed booking, an open withdrawal, a web payment in progress (pending, under review,
--     or created within the last hour), or an answered call from the last day not yet billed. Nothing is refunded,
--     settled, charged or paid twice, or lost, because deletion never races those flows: the check runs after locking
--     the person's profile, companion profile, wallet and earnings rows, which every flow that opens a booking, a
--     hold or a withdrawal also locks (directly or through its foreign-key check);
--   * records each deletion in private.closed_accounts (wallet and earnings balances at that moment, last ledger
--     entry), and counts any later posting to a closed account (a late payment capture, a refund) there too, so
--     finance can settle it; admins read it through public.admin_closed_accounts();
--   * makes private.notify skip accounts that no longer exist, so a late payment event for a deleted account is
--     recorded instead of failing on the notification and being retried for ever;
--   * adds public.my_account_deletion_blockers() so the API can check before it removes any photo.
--
-- What deletion still removes, on purpose (personal data and activity, not books): the profile, photos, messages,
-- matches, call history (a call's charge, if any, stays in the token ledger), notifications, payout account details and
-- derived entitlements (the purchase that backed one stays in store_purchases). Bookings keep their rows with the
-- deleted party set to null; their holds keep both ids.
--
-- Rollback: docs/rollback/20261218_financial_records_survive_deletion.rollback.sql. It refuses to run once any account
-- has been deleted with this migration in place, because restoring the foreign keys would have to erase or rewrite
-- those records.

alter table public.token_wallets drop constraint token_wallets_user_id_fkey;
alter table public.token_ledger drop constraint token_ledger_user_id_fkey;
alter table public.financial_transaction_snapshots drop constraint financial_transaction_snapshots_user_id_fkey;

comment on column public.token_wallets.user_id is
  'Account id. No foreign key: the wallet outlives a deleted account for accounting (see private.closed_accounts).';
comment on column public.token_ledger.user_id is
  'Account id. No foreign key: ledger rows are permanent and outlive a deleted account.';
comment on column public.financial_transaction_snapshots.user_id is
  'Account id. No foreign key: snapshots are immutable and outlive a deleted account.';

-- Strictly append-only now that no cascade can reach the ledger.
create or replace function private.ledger_is_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The token ledger is append-only.' using errcode = '42501';
end;
$$;
create trigger ledger_no_truncate before truncate on public.token_ledger
  for each statement execute function private.ledger_is_append_only();

-- One row per deleted account: what it held when it closed, and what was posted to it afterwards. No client can read
-- it (RLS on, no policy, no grant); admins use public.admin_closed_accounts().
create table private.closed_accounts (
  user_id uuid primary key,
  closed_at timestamptz not null default now(),
  wallet_balance bigint not null default 0,
  earnings_available bigint not null default 0,
  earnings_reserved bigint not null default 0,
  last_ledger_entry bigint,
  post_closure_entries int not null default 0 check (post_closure_entries >= 0),
  post_closure_token_delta bigint not null default 0,
  post_closure_earnings_delta bigint not null default 0,
  last_post_closure_at timestamptz
);
alter table private.closed_accounts enable row level security;
revoke all on private.closed_accounts from public, anon, authenticated;

-- What stops an account from being deleted right now. Empty when it can go.
create function private.account_deletion_blockers(p_user uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when exists (select 1 from public.booking_token_holds h
                      where h.member_id = p_user and h.status in ('held', 'frozen'))
         then 'booking_tokens_held' end,
    case when exists (select 1 from public.booking_token_holds h
                      where h.companion_id = p_user and h.status in ('held', 'frozen'))
         then 'companion_booking_open' end,
    case when exists (select 1 from public.bookings b
                      where (b.member_id = p_user or b.companion_id = p_user) and b.status = 'disputed')
         then 'booking_disputed' end,
    case when exists (select 1 from public.withdrawal_requests w
                      where w.creator_id = p_user
                        and w.status in ('requested', 'approved', 'processing', 'submitted', 'needs_review'))
         then 'withdrawal_open' end,
    case when exists (select 1 from public.payment_orders o
                      where o.user_id = p_user
                        and (o.status in ('pending', 'needs_review')
                             or (o.status = 'created' and o.created_at > now() - interval '1 hour')))
         then 'payment_in_progress' end,
    case when exists (select 1 from public.call_sessions c
                      where (c.caller_id = p_user or c.callee_id = p_user)
                        and c.answered_at is not null and c.billing_status = 'pending'
                        and coalesce(c.ended_at, c.answered_at) > now() - interval '1 day')
         then 'call_billing_pending' end
  ], null);
$$;
revoke execute on function private.account_deletion_blockers(uuid) from public, anon, authenticated;

create function public.my_account_deletion_blockers()
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  return private.account_deletion_blockers(uid);
end;
$$;
revoke execute on function public.my_account_deletion_blockers() from public, anon;
grant execute on function public.my_account_deletion_blockers() to authenticated;

-- Runs on every route that deletes a profile (the member's own deletion, the dashboard, an admin). First locks the rows
-- that every money flow for this person locks too: a new booking takes a key-share lock on the member's profile and on
-- the companion's companion profile (foreign keys) and updates the member's wallet; a withdrawal updates the earnings
-- account; opening a dispute locks the booking row. So a flow already in progress finishes first and is then seen by the check (each statement here takes a
-- fresh snapshot), and a flow starting later waits for the deletion and then fails its foreign-key check.
create function private.profile_deletion_keeps_books()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  blockers text[];
begin
  perform 1 from public.profiles p where p.id = old.id for update;
  perform 1 from public.companion_profiles c where c.user_id = old.id for update;
  perform 1 from public.token_wallets w where w.user_id = old.id for update;
  perform 1 from public.creator_earnings_accounts e where e.creator_id = old.id for update;
  -- A dispute opened on one of this person's bookings at the same moment locks that booking row; wait for it too.
  perform 1 from public.bookings b
  where (b.member_id = old.id or b.companion_id = old.id) and b.status in ('accepted', 'completed', 'disputed')
  for update;
  blockers := private.account_deletion_blockers(old.id);
  if cardinality(blockers) > 0 then
    raise exception 'This account cannot be deleted while money is in flight: %. Finish or cancel those first.',
      array_to_string(blockers, ', ')
      using errcode = '55006', detail = array_to_string(blockers, ',');
  end if;
  insert into private.closed_accounts (user_id, wallet_balance, earnings_available, earnings_reserved, last_ledger_entry)
  values (
    old.id,
    coalesce((select w.balance from public.token_wallets w where w.user_id = old.id), 0),
    coalesce((select e.available from public.creator_earnings_accounts e where e.creator_id = old.id), 0),
    coalesce((select e.reserved from public.creator_earnings_accounts e where e.creator_id = old.id), 0),
    (select max(l.id) from public.token_ledger l where l.user_id = old.id)
  )
  on conflict (user_id) do update
  set closed_at = now(), wallet_balance = excluded.wallet_balance, earnings_available = excluded.earnings_available,
      earnings_reserved = excluded.earnings_reserved, last_ledger_entry = excluded.last_ledger_entry;
  return old;
end;
$$;
revoke execute on function private.profile_deletion_keeps_books() from public, anon, authenticated;
create trigger keep_books_on_delete before delete on public.profiles
  for each row execute function private.profile_deletion_keeps_books();

-- Postings to an account after it closed (a late payment capture, a refund, a clawback) are counted on its closure
-- record for settlement. The posting itself goes through unchanged.
create function private.count_post_closure_posting()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'token_ledger' then
    update private.closed_accounts
    set post_closure_entries = post_closure_entries + 1, post_closure_token_delta = post_closure_token_delta + new.delta,
        last_post_closure_at = now()
    where user_id = new.user_id;
  else
    update private.closed_accounts
    set post_closure_entries = post_closure_entries + 1,
        post_closure_earnings_delta = post_closure_earnings_delta + new.available_delta + new.reserved_delta,
        last_post_closure_at = now()
    where user_id = new.creator_id;
  end if;
  return null;
end;
$$;
revoke execute on function private.count_post_closure_posting() from public, anon, authenticated;
create trigger count_post_closure after insert on public.token_ledger
  for each row execute function private.count_post_closure_posting();
create trigger count_post_closure after insert on public.creator_earnings_ledger
  for each row execute function private.count_post_closure_posting();

-- Admins' reconciliation view of closed accounts.
create function public.admin_closed_accounts(p_limit int default 200)
returns table (user_id uuid, closed_at timestamptz, wallet_balance bigint, wallet_balance_now bigint,
               earnings_available bigint, earnings_reserved bigint, post_closure_entries int,
               post_closure_token_delta bigint, post_closure_earnings_delta bigint, last_post_closure_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_role('admin');
  return query
  select c.user_id, c.closed_at, c.wallet_balance,
         coalesce((select w.balance from public.token_wallets w where w.user_id = c.user_id), 0),
         c.earnings_available, c.earnings_reserved, c.post_closure_entries, c.post_closure_token_delta,
         c.post_closure_earnings_delta, c.last_post_closure_at
  from private.closed_accounts c
  order by c.post_closure_entries > 0 desc, c.closed_at desc
  limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end;
$$;
revoke execute on function public.admin_closed_accounts(int) from public, anon;
grant execute on function public.admin_closed_accounts(int) to authenticated;

-- Notifications go only to accounts that still exist (a late payment event for a deleted account must not fail).
create or replace function private.notify(p_user uuid, p_kind text, p_title text, p_body text, p_booking uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, kind, title, body, booking_id)
  select p_user, p_kind, p_title, coalesce(p_body, ''), p_booking
  where p_user is not null and exists (select 1 from public.profiles p where p.id = p_user);
$$;

-- No TRUNCATE on any financial record, by any role. TRUNCATE skips the row triggers that keep these tables
-- append-only, and Supabase's default privileges give service_role TRUNCATE on every public table. So: revoke that
-- privilege from the API roles, and add a statement guard that stops TRUNCATE even by the owner (it also stops a
-- TRUNCATE ... CASCADE that would reach these tables from bookings or profiles). The revoked grants are recorded so the
-- rollback can restore exactly what was there. Nothing in RentMate truncates these tables.
create table private.revoked_truncate_grants (
  table_name text not null,
  grantee text not null,
  primary key (table_name, grantee)
);
alter table private.revoked_truncate_grants enable row level security;
revoke all on private.revoked_truncate_grants from public, anon, authenticated;

create or replace function private.financial_records_no_truncate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Financial records are permanent: % cannot be truncated.', tg_table_schema || '.' || tg_table_name
    using errcode = '42501';
end;
$$;

do $$
declare
  t text;
  g record;
begin
  foreach t in array array[
    'public.booking_settlement_reversals', 'public.booking_token_hold_events', 'public.booking_token_holds',
    'public.creator_booking_earnings', 'public.creator_earnings_accounts', 'public.creator_earnings_ledger',
    'public.financial_transaction_snapshots', 'public.gift_reversals', 'public.gift_sends', 'public.payment_orders',
    'public.payment_resolutions', 'public.platform_commission_entries', 'public.platform_revenue_ledger',
    'public.store_purchase_events', 'public.store_purchases', 'public.token_ledger', 'public.token_wallets',
    'public.transactions', 'public.withdrawal_events', 'public.withdrawal_requests',
    'public.booking_token_quotes', 'public.call_sessions', 'public.financial_config_approvals',
    'public.financial_config_versions',
    'private.closed_accounts', 'private.payment_webhook_events', 'private.payout_webhook_events'] loop
    -- Record, then revoke, every TRUNCATE grant held by a role other than the owner.
    for g in
      select case when a.grantee = 0 then 'public' else a.grantee::regrole::text end as role
      from pg_class c, aclexplode(c.relacl) a
      where c.oid = t::regclass and a.privilege_type = 'TRUNCATE' and a.grantee <> c.relowner
    loop
      insert into private.revoked_truncate_grants (table_name, grantee) values (t, g.role);
      execute format('revoke truncate on %s from %s', t, g.role);
    end loop;
    -- token_ledger keeps its own guard (ledger_no_truncate, above); every other table gets this one.
    if t <> 'public.token_ledger' then
      execute format('create trigger financial_records_no_truncate before truncate on %s '
                     'for each statement execute function private.financial_records_no_truncate()', t);
    end if;
  end loop;
end $$;
