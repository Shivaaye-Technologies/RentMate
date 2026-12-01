# RentMate web: remaining work before launch

Status 2026-12-01. "Built" means in the integration tree with passing tests. Nothing below is faked in the product:
unbuilt checks and payments are not shown as successful anywhere.

## 1. Business rules to preserve (none were removed)

| Rule                                                                       | Current state                                                                        | Plan                                                           |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Customer gives the meetup OTP; the companion enters it in their own app    | **Built** (`booking_checkin_code`, `booking_check_in`, `CheckInPanel`)               | Also recover the staging-only no-show fix (reconciliation §2a) |
| Token pricing and tax with effective dates, approvals, immutable snapshots | **Built** (`financial_config_versions`, two-person approval, `FinancialConfigAdmin`) | Web payments (§4) must snapshot the active version per order   |
| Female companions: first month without Premium, then Premium required      | **Not built**                                                                        | §3.1                                                           |
| Male companions: Premium required from the start                           | **Not built**                                                                        | §3.1                                                           |
| Withdrawals: companions only; disabled until explicit approval             | **Not built** (nothing pays out; the ledgers exist)                                  | §3.2                                                           |
| Gifts                                                                      | **Not built**                                                                        | §3.3. A gift is not a token transfer.                          |

## 2. Verification (all users: phone OTP, email OTP, selfie/liveness; companions also government ID and age)

Common model, the first piece to build:

- **Storage.** `private.user_verifications(user_id, kind, status, provider, provider_ref, verified_at, expires_at)`,
  where `kind` is phone, email, selfie or government_id.
  - It is written only by Supabase Auth facts (`auth.users.phone_confirmed_at`, `email_confirmed_at`) or by
    signature-verified vendor webhooks through the API with an integration secret.
  - The browser never writes it.
- **Reading.** `public.my_verification_status()` returns booleans only.
- **Enforcement.** `verification_enforced` (admin switch, off by default, so testers are not locked out before the
  providers exist).
  - When it is on, the database refuses booking requests, likes and messages, and companion approval, until the
    required checks are done.
  - The UI shows "Verify your phone" and similar, never a green tick without a stored result.

| Check                         | Provider needed                                                                                                                                                                    | Plan                                                                                                                                                                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone OTP                     | SMS sender through Supabase Phone Auth (Twilio, MessageBird, Vonage or Textlocal), or MSG91 through Supabase's Send-SMS hook. India needs a DLT-registered sender ID and template. | Existing email accounts add a phone with `auth.updateUser({ phone })` + `verifyOtp({ type: "phone_change" })`; new sign-ups do it in onboarding. Rate-limit resends and use CAPTCHA (Supabase Auth).                      |
| Email OTP                     | Supabase SMTP on the production domain (SPF, DKIM, DMARC)                                                                                                                          | Change the confirmation template to a 6-digit `{{ .Token }}` code with `verifyOtp({ type: "email" })`. Existing confirmed emails count as verified.                                                                       |
| Selfie/liveness               | Liveness vendor (e.g. HyperVerge, IDfy, Signzy or AWS Face Liveness). Pick one with an India data residency option.                                                                | The API creates a session, the browser runs the vendor SDK, and the vendor webhook (HMAC-verified) sets the status. Store result + reference only, **no face images** in RentMate. Explicit consent screen.               |
| Companion government ID + age | KYC vendor or DigiLocker partner                                                                                                                                                   | Store a verified 18+ flag, verified gender (for §3.1), masked ID (last 4) and vendor reference. **Never store a full Aadhaar number** (UIDAI rules) or ID images. Companion approval requires `government_id = verified`. |

## 3. Business features

### 3.1 Companion Premium requirement (founder rule, unchanged)

- **Who.** A companion is "active" only if `approved` **and** one of:
  - the verified gender is female and fewer than 30 days have passed since approval (the first-month exemption,
    counted from the approval date, once per person);
  - an active Premium entitlement in `token_subscription_entitlements`.
  - Male companions need Premium from approval.
- **Effect.** Inactive companions stay listed as "unavailable" and cannot accept bookings. Upcoming accepted bookings
  stay honoured.
- **Gender source.** Use the **KYC-verified** gender (§2), not the self-declared profile field. Otherwise anyone could
  claim the exemption.
- **Before building.** Get written legal confirmation that gender-based pricing is acceptable in India and under
  Google Play policy. The rule is kept exactly as stated until counsel or the founder says otherwise.

### 3.2 Withdrawals (companion-only; disabled)

- **Eligibility.** `private.withdrawal_eligible(user)` is true only when all of these hold:
  - the user is an approved companion;
  - government ID is verified;
  - PAN and bank details are verified by the payout provider;
  - the Premium rule (§3.1) is satisfied;
  - the account is not suspended;
  - the balance is above the minimum.
- **Customers** are never eligible.
- **Switch.** `withdrawals_enabled` stays false and nothing calls a payout API until the founder approves in writing.
  That approval also needs:
  - a payout provider (e.g. RazorpayX);
  - a tax review (TDS/TCS on platform payouts);
  - maker-checker approval per payout.
- **Ledger.** Payouts come only from creator earnings (booking and gift earnings), never from purchased tokens.

### 3.3 Gifts: a safe model

A gift is a **purchase of a catalogue item for a companion**. It is not a transfer of tokens.

- **Catalogue.** `gift_catalog` with an effective-dated token price, commission percentage and tax snapshot, all
  admin-configured with the same approval flow as pricing.
- **`public.send_gift(p_gift, p_recipient, p_context, p_idem)`** (security definer):
  - Checks:
    - the sender has enough purchased tokens;
    - the recipient is an approved companion;
    - the two people share a context: a booking, a call or a match chat;
    - neither has blocked the other, and neither is suspended;
    - daily and per-recipient caps are respected;
    - the idempotency key is new.
  - Debit: the sender's wallet, reason `gift_purchase`, with an immutable snapshot of price, commission and tax.
  - Credit: the recipient's **creator earnings ledger** (`gift_earnings`, pending). **Not** the recipient's spendable
    wallet. The recipient cannot spend, re-gift or transfer it.
  - Platform commission entry.
- **Refunds and reversal:** admin only, with an audit row.
- **Withdrawal:** gift earnings follow §3.2 (off until approved).
- **Why this keeps the rule "no user-to-user token transfers":**
  - no wallet ever credits another wallet;
  - value can only move member → catalogue purchase → companion earnings;
  - earnings are not tokens.

## 4. Web token payments (sandbox first)

Provider proposal: **Razorpay** (India, UPI, test mode).

- **Order.** `POST /api/v1/payments/orders` takes `{ package_id }`.
  - The server reads the active package version and creates the Razorpay order with that amount.
  - It stores `payment_orders` with the price and tax snapshot.
  - The browser never sends an amount.
- **Checkout** runs in the browser. The browser's "success" callback is **not** trusted; it only shows "processing".
- **Webhook.** `POST /api/v1/payments/razorpay/webhook`, outside requireAuth, raw body.
  - Verify `X-Razorpay-Signature` = HMAC-SHA256(raw body, webhook secret) in constant time.
  - On `payment.captured`, call the DB with the `razorpay` integration secret to credit tokens.
  - The credit is idempotent on `payment_id` and checks that the order amount matches.
  - `refund.processed` and `payment.failed` lead to a reversal or a mark.
  - The concurrency test covers duplicate webhooks.
- **Live switch** stays off ("never enable live purchases" until approved).
- **Secrets:** `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` are server-only and are added to the bundle-secret
  scan.

## 5. Push delivery

Already present: the device registry (Android Expo tokens + Web Push), preferences (nearby off by default), safe
payload contract, unsubscribe on sign-out.

Remaining:

- **Outbox.** `notification_outbox` filled from `private.notify`, honouring preferences, with a dedupe key per
  (user, kind, booking/message).
- **Worker.** The API job (secret-guarded) claims rows `for update skip locked` and retries with backoff.
- **Delivery.**
  - Android: the Expo Push API, with tickets, then receipts.
  - Chrome: `web-push` with the VAPID private key (server-only).
- **Token cleanup.** Remove `DeviceNotRegistered` tokens and 404/410 endpoints.
- **Lock-screen copy** stays generic ("New activity on RentMate"), with no names, places or message text.
- **Switch** `push_delivery_enabled` stays off until approved.
- **Android client registration** is not on GitHub; push it from the local worktree first (integration review §1.4).

## 6. Privacy, consent and legal documents (counsel required)

- **Privacy policy** under India's DPDP Act 2023:
  - purposes; consent; grievance officer; data-principal rights;
  - retention schedule (chats, bookings, KYC results, coordinates 30 days);
  - processors (Supabase, Render, LiveKit, Google Maps, SMS/KYC/payment vendors).
  - Google's Places policies require a public privacy policy and terms of use.
- **Terms of use, community guidelines, companion agreement:**
  - non-sexual companionship only;
  - public places;
  - no contact sharing.
- **Refund and cancellation policy.** Token holds, no-show refunds, disputes.
- **Consent screens:**
  - location ("only on this screen, never saved");
  - camera and microphone for calls;
  - KYC and liveness;
  - marketing (opt-in).
- **Cookie and storage notice.**
- **Google Maps:** link Google's Terms and Privacy Policy wherever Places content appears. Decide the place-name
  retention question (integration review §2).

## 7. Manual browser test plan (not yet performed)

Use staging, two test accounts (member M and approved companion C), a third account X, and sandbox tokens. Record a
screenshot for each step.

| #   | Device / browser       | Steps                                                                                                                                 | Expected                                                                                    |
| --- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 1   | Desktop Chrome 1440 px | Map tab → Public places → type "Hauz Khas, Delhi" (no permission)                                                                     | Area list with Google Maps attribution; no permission prompt                                |
| 2   | Desktop                | "Use my location" → Block                                                                                                             | Message to search manually; nothing breaks                                                  |
| 3   | Android Chrome         | "Use my location" → Allow                                                                                                             | Nearby cafes with distance; list/map toggle; pins                                           |
| 4   | Tablet 768 px          | Categories, radius, search, place details                                                                                             | Ratings and hours only when Google has them; photo credit links open https only             |
| 5   | Desktop (M)            | Book C → Find on map → pick a cafe → submit                                                                                           | Name, address and pin shown; booking created; card says "Proposed"                          |
| 6   | Desktop (M)            | Type a place "Flat 3, …"                                                                                                              | Refused as a home address                                                                   |
| 7   | Android (C)            | Open the request                                                                                                                      | Same place and pin; "Suggest a different place" → pick a park                               |
| 8   | Desktop (M)            | Open the booking                                                                                                                      | Suggestion shown; "Keep current place" → history lists the decline; chat system message     |
| 9   | Android (C)            | Accept the booking                                                                                                                    | Both see "Confirmed meeting place" with the same pin                                        |
| 10  | Both                   | Route and directions → choose a start → Car/Bike/Transit/Walk                                                                         | Time and distance "estimate from Google"; route line drawn                                  |
| 11  | Android                | "Navigate in Google Maps"                                                                                                             | Google Maps app opens at the place; back returns to RentMate unchanged                      |
| 12  | Desktop + Android      | M calls C → in call tap "Meeting place" → Navigate                                                                                    | Panel says it is the booking place, not live location; the call continues in RentMate's tab |
| 13  | Desktop (X)            | Console: `supabase.from("booking_place_proposals").select()` and `.from("bookings").update({meeting_lat:1}).eq("id","<M's booking>")` | Empty result; update refused                                                                |
| 14  | Desktop (X)            | `POST /api/v1/bookings/<M's booking>/place` with X's token                                                                            | 404                                                                                         |
| 15  | All                    | Notifications for place changes                                                                                                       | No address in the notification text                                                         |
| 16  | All                    | Sign out with browser push enabled                                                                                                    | Signs out even if push revoke fails                                                         |
| 17  | All                    | No horizontal scroll at 390/768/1440 px; keyboard focus visible; screen-reader labels on map, list and buttons                        | Pass                                                                                        |

Do not mark any of these as passed until they have been run.

## 8. Suggested order

1. Merge the integration branch with both patches after review.
2. Run the staging reconciliation, recovering the no-show migration first.
3. Decide on Google retention and adopt the strict design if needed.
4. Build the verification model (§2) with enforcement off, then plug in vendors.
5. Razorpay sandbox (§4).
6. Push outbox (§5).
7. Gifts (§3.3).
8. The Premium rule (§3.1) after legal sign-off.
9. Withdrawals (§3.2) only with explicit approval.
10. Legal documents (§6) in parallel.

## 9. Status addendum (2026-12-01, second session)

- Done in the review tree: the `contact_guard_v2.sql` suite is registered; push-device revocation at sign-out is
  bounded to 5 s, with tests; the recovered no-show migration is added as forward migration `20261201120000` with
  its suite (29/29) and rollback.
- Still blocked: Google name/address retention (decision pending); `test:db:concurrency` (needs CI or a host with System V shared memory);
  the `cross-spawn` lockfile patch (applies cleanly and clears GHSA-ghv9-86vm-4v8m, but 7.1.2 was published
  2026-11-29 without a provenance attestation, after 7.1.0 and 7.1.1 the same day; not applied, wait or review
  upstream first); Android push client registration (not built anywhere); every
  manual browser test in §7 (not performed).
- The untracked local migrations listed in the reconciliation addendum are backed up outside the repository
  (`~/storage/downloads/rentmate-android-untracked-20261201.tgz` and `…-uncommitted-20261201.diff`); they still
  need their own branches before integrating.
