# RentMate staging and Android acceptance checklist

Status 2026-12-03, branch `feat/platform-completion`. Nothing below has been run against staging or on a device yet.
Mark each line only after running it, with the date, tester and a screenshot or log reference. Never run these
against production.

## 0. Preconditions (each needs owner approval)

1. **Staging migrations**, applied by name, one at a time, after a fresh backup, following
   `RENTMATE_MIGRATION_RECONCILIATION.md` §3 (never `supabase db push`). After the existing pending files, in order:
   1. `20261203090000_verification_and_companion_eligibility`
   2. `20261203100000_earnings_ledgers_and_gifts` (copies existing booking earnings and commission into the new
      ledgers once; check `admin_ledger_reconciliation()` is all `ok` immediately after)
   3. `20261203110000_companion_withdrawals`
   4. `20261203112000_concurrency_hardening`
   5. `20261203120000_web_token_payments`
   6. `20261203130000_audit_fixes`, then this branch's `20261203140000` to `20261203190000`. The complete order,
      dependencies and prerequisites (the staging ledger and the `contact_guard_v2` alias) are in
      `docs/DEPLOYMENT_MIGRATION_ORDER.md`. **`20261203160000_booking_messages_page` must be applied before deploying
      either app build from this branch**: their booking chat has no fallback.

   After each: run the matching suite against a disposable copy, not staging; compare statement md5s with the files;
   record the row in the staging ledger.

2. **Integration secrets** (generate 48+ random characters each; store once with
   `select private.set_integration_secret('<name>', '<value>')` and set the same value on the API):
   `verification` ↔ `VERIFICATION_DB_SECRET`, `payouts` ↔ `PAYOUTS_DB_SECRET`, `payments` ↔ `PAYMENTS_DB_SECRET`.
   Adapter/provider secrets: `VERIFICATION_WEBHOOK_SECRET`, `PAYOUT_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.
3. **Razorpay test account**: `RAZORPAY_KEY_ID` must start with `rzp_test_` (the API refuses anything else). Webhook
   URL `https://<api>/api/v1/payments/razorpay/webhook`, events `payment.captured`, `payment.failed`,
   `refund.processed`.
4. **Approved prices and tax**: one `token_pricing` and one `tax_rule` version, proposed by one admin and approved by
   another, with matching inclusive/exclusive treatment. The tax rate and review evidence come from the tax adviser.
5. **Test accounts**: member M, companion CF (female per KYC), companion CM (male per KYC), stranger X, admins A1 and
   A2, super admin S. M, CF, CM and X have `is_tester = true`.

## 1. Verification and eligibility (enforcement off, then on)

| #    | Steps                                                                                                   | Expected                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 1.1  | Web and Android: Profile → Verification as M                                                            | Phone, email, selfie rows; none "Done" unless confirmed in Supabase Auth or recorded by a vendor |
| 1.2  | As CF (has a companion profile)                                                                         | Also the "Government ID and age" row                                                             |
| 1.3  | Enforcement off: M likes, messages and books                                                            | Works (default for testers)                                                                      |
| 1.4  | S turns enforcement on (Admin → Verification, reason recorded)                                          | Audit log entry; A1 trying the same is refused                                                   |
| 1.5  | Unverified X likes or messages                                                                          | Refused: "Verify your phone number, email address and selfie first…"                             |
| 1.6  | Adapter posts a signed selfie result for M; replay the same request                                     | First 200 `verified`; replay 200 `duplicate`; unsigned or stale (>5 min) request 401             |
| 1.7  | Admin approves a companion without a verified government ID                                             | Refused ("verification:government_id")                                                           |
| 1.8  | Adapter posts a government ID with `adult: false`                                                       | Stored as failed; companion cannot be approved                                                   |
| 1.9  | Premium rule: S tries to switch it on with no approval reference                                        | Refused (F-12)                                                                                   |
| 1.10 | With legal approval recorded: CM (male, no Premium) accepts a booking; CF (female, first month) accepts | CM refused "needs an active Premium membership"; CF accepted; CF sees the exemption end date     |

## 2. Gifts and earnings

| #   | Steps                                                                        | Expected                                                                                  |
| --- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 2.1 | A1 proposes a gift; A1 tries to approve it; A2 approves                      | Self-approval refused; A2's approval works; approved price cannot be edited               |
| 2.2 | Gift sandbox off: M sends a gift in a match chat                             | Refused "Gifts are not available yet"                                                     |
| 2.3 | Sandbox on: M sends a gift to CF (match chat, then booking card); double-tap | One gift, one wallet debit; CF earnings + (price − commission); notification generic only |
| 2.4 | X (no shared booking/call/match) or a blocked member sends a gift            | Refused                                                                                   |
| 2.5 | CF opens Wallet/Earnings                                                     | Earnings separate from tokens; wallet balance unchanged by gifts                          |
| 2.6 | A1 refunds the gift twice                                                    | First refunds M fully and reverses CF's earnings; second refused                          |
| 2.7 | Admin → Gifts & ledgers                                                      | Reconciliation: all checks balance                                                        |

## 3. Withdrawals (sandbox payouts only)

| #   | Steps                                                                                        | Expected                                                                                       |
| --- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 3.1 | CF opens Earnings → Withdraw with nothing configured                                         | Lists what is missing (not available yet, government ID, bank account)                         |
| 3.2 | S records a rate without an approval reference; then with one                                | Refused; then recorded and audited                                                             |
| 3.3 | Adapter posts a signed beneficiary "verified" event for CF (last 4 only)                     | Accepted; a full account number in the event is refused (400)                                  |
| 3.4 | CF requests a withdrawal below the minimum, above withdrawable, then a valid one; double-tap | Refusals with clear text; one request; earnings move to "Reserved"                             |
| 3.5 | M (customer) tries to withdraw                                                               | Refused: only approved companions                                                              |
| 3.6 | A1 approves; API worker runs (`PAYOUT_PROVIDER=sandbox`)                                     | Claimed once, submitted, sandbox "paid"; reserved → paid out; companion notified               |
| 3.7 | Beneficiary ref `down_…` (outage) and `fail_…` (bank rejects)                                | Retries with backoff then fails and returns the earnings; `fail_` returns earnings immediately |
| 3.8 | Replay the provider's "paid" webhook; send "paid" for a payout already released              | Duplicate reported; contradiction goes to "Being checked"; A1 resolves it                      |
| 3.9 | Admin → Withdrawals                                                                          | Reconciliation: all accounts match; live payouts shown as "locked off"                         |

## 4. Web token purchases (Razorpay test mode)

| #   | Steps                                                                      | Expected                                                                                        |
| --- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 4.1 | Wallet as M before prices are approved                                     | No "Buy tokens" section                                                                         |
| 4.2 | After approval: M buys a package with a Razorpay test card                 | Checkout opens (no CSP errors in the console); after success "Confirming…", then "Tokens added" |
| 4.3 | Edit the amount in browser dev tools before checkout                       | Server ignores it (only the package code is sent; the Razorpay order has the server's amount)   |
| 4.4 | Razorpay dashboard: resend the webhook                                     | Credited once                                                                                   |
| 4.5 | Test card failure                                                          | No tokens; order "failed"                                                                       |
| 4.6 | Full refund from the Razorpay dashboard; then refund after spending tokens | Tokens reversed; shortfall case reverses what is left and is flagged                            |
| 4.7 | Non-tester account                                                         | Refused: test purchases only for test accounts                                                  |

## 5. Android (internal test build)

| #   | Steps                                                                   | Expected                                                         |
| --- | ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 5.1 | Profile → Verification                                                  | Same rows and states as the web                                  |
| 5.2 | Booking detail (accepted, as member) → Send a gift                      | Same rules as web; retry after airplane mode charges once        |
| 5.3 | Wallet as companion                                                     | Earnings card, Withdraw form and history; cancel while "Waiting" |
| 5.4 | Wallet history                                                          | Every entry has a label (no raw codes such as `gift_purchase`)   |
| 5.5 | Token packs                                                             | Still Google Play Billing (sandbox), not Razorpay (Play policy)  |
| 5.6 | Booking refused for an unverified member or a companion needing Premium | Same wording as web                                              |

## 6. Security regressions (run as X from the browser console or with curl)

- `supabase.from("creator_earnings_ledger").select()` and `.from("withdrawal_requests").select("beneficiary_ref")`:
  empty or permission denied.
- `supabase.rpc("payouts_claim", { p_secret: "x" })`, `rpc("payments_record_event", …)`,
  `rpc("verification_record_result", …)` without the secret: refused.
- `rpc("admin_decide_withdrawal", …)` as the companion who requested it: refused.
- POST the three webhooks unsigned or with a stale timestamp: 401, nothing stored.
- `update payout_settings set live_enabled = true` / `payment_settings` / `gift_settings` as the database owner:
  check constraint violation.

## 7. Not covered here (blocked on external decisions)

Vendor selection and contracts (SMS, liveness/KYC, payout provider), live keys, legal opinion for the Premium rule,
tax adviser's rate and evidence, store approval for paid features, privacy policy and terms (see the completion
report).
