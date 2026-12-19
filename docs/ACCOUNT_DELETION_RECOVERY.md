# Account deletion: forward recovery for migration 32

Migration `20261218090000_financial_records_survive_deletion` (row 32 in `docs/DEPLOYMENT_MIGRATION_ORDER.md`) is
irreversible once any account has been deleted under it. Deleting an account then keeps its token, payment and
earnings records with no account behind them, and records the closure in `private.closed_accounts`. The rollback
(`docs/rollback/20261218_financial_records_survive_deletion.rollback.sql`) puts back the old cascading foreign keys, so
it refuses (SQLSTATE 55000) as soon as a closure record or an orphaned wallet, ledger or snapshot row exists. It
refuses as one transaction: nothing changes. The closure records cannot be removed to get round it: they cannot be
truncated (the guard stops even the owner), and deleting them would erase financial history, which this procedure never
does.

If the migration turns out to be wrong after accounts have closed, fix it forward:

1. **Do not run the rollback.** It will refuse; never edit it to skip the check.
2. **Stop new closures.** Return 503 from `DELETE /api/v1/account` (deploy the API with deletion switched off, or
   roll the API back to a build without the route), revoke `execute` on `public.delete_my_account()` from
   `authenticated`, and pause account deletions from the Supabase dashboard and admin tools.
3. **Preserve evidence.** Take a backup or note the point-in-time recovery timestamp. Export
   `public.admin_closed_accounts()` and any wallet, ledger or snapshot rows whose account no longer exists, for finance.
4. **Write a forward migration** (a new timestamped file; never edit an applied one) that replaces only the defective
   function or trigger with `create or replace`. Keep the three foreign keys dropped, keep `private.closed_accounts`,
   and keep the TRUNCATE protection.
5. **Re-test before applying:** `financial_records_retained.sql`, the deletion races (#21 in
   `scripts/test-db-concurrency.sh`), the rollback-refusal check, and `npm run test:rollback`.
6. **Settle money with finance outside the database.** For each closed account with `post_closure_entries > 0` or a
   remaining balance, refund through the payment provider or pay out through the payout provider, and record it by
   appending ledger entries with their own idempotency keys. Never delete or rewrite rows.
7. **If referential integrity must return**, point the foreign keys at a new account registry that holds both live and
   closed account ids. Never restore the cascades from accounts to financial tables.
8. **Re-enable deletion**, then watch `admin_closed_accounts()` and `admin_job_health()` for a few days.

Approvals: the owner approves stopping deletions and any forward migration; finance approves every settlement; changes
to financial record retention need the owner and qualified Indian counsel (see `docs/legal-drafts/README.md`).
