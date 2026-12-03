# RentMate verification: implemented versus awaiting vendors

Status 2026-12-03 (`feat/platform-completion`). **No verification check can be completed by members today, and
enforcement is off.** Nothing in the apps claims a check passed unless the database recorded it. Keep
`verification_settings.enforced` off until every row below marked "awaiting" is configured and tested on staging.

## What is implemented (server-side, tested)

| Piece                  | Where                                                                               | Notes                                                                                                                                                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stored results         | `private.user_verifications`, `private.user_verification_events`                    | Results only: no images, no full ID numbers (last 4 at most). Every event is logged with its outcome (applied, stale, contradictory).                                                                             |
| Decision ordering      | `private.record_verification` (migration `20261203130000_audit_fixes`)              | Each result needs the vendor's signed decision time; only strictly newer decisions apply; a failed/revoked/expired vendor session never re-verifies.                                                              |
| Vendor webhook         | `POST /api/v1/verification/webhook` (`apps/api/src/verification/`)                  | HMAC-SHA256 over timestamp and raw body, 5-minute window, strict schema; answers 503 until `VERIFICATION_WEBHOOK_SECRET` and `VERIFICATION_DB_SECRET` are set.                                                    |
| Manual document review | `public.admin_record_verification`                                                  | Admin only, reason required, audited. The only way anyone can become verified today.                                                                                                                              |
| Enforcement (when on)  | Triggers and functions in `20261203090000` and `20261203130000`                     | Likes, messages, booking requests and chat, gifts, starting calls, joining live streams and private sessions; companion approval, listings, availability, accepting bookings, withdrawals (government ID always). |
| Status for members     | `public.my_verification_status()`; web Profile → Verification; Android Verification | Booleans only; never "done" without a stored result.                                                                                                                                                              |

## What is awaiting external vendors or settings

| Check                       | Missing dependency                                                                                                                                                              | Missing in the apps                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone OTP                   | An SMS provider configured in Supabase Phone Auth (or the Send-SMS hook), with a DLT-registered sender and template for India (F-04).                                           | A screen to add a phone number and enter the code (`auth.updateUser({ phone })` + `verifyOtp({ type: "phone_change" })`).                                                  |
| Email OTP                   | Supabase "Confirm email" switched on with production SMTP (SPF, DKIM, DMARC) and a 6-digit code template (F-17). With auto-confirm on, email counts as verified without a code. | A code-entry screen if the template uses codes.                                                                                                                            |
| Selfie / liveness           | A liveness vendor (e.g. HyperVerge, IDfy, Signzy or AWS Face Liveness) with an India data-residency option and a contract (F-05).                                               | An API endpoint that starts a vendor session bound to the signed-in member, the vendor SDK screen, and the adapter that signs results for the webhook (with `decided_at`). |
| Government ID and age (18+) | A KYC vendor or DigiLocker partner (F-05). Never store a full Aadhaar number or ID images.                                                                                      | Same as selfie: session start, vendor screen, adapter.                                                                                                                     |

No vendor credentials exist in this repository or in configuration, and none were invented. The webhook expects a
normalised event from an adapter that does not exist yet; it must be written for the chosen vendor.

## Unresolved product decisions

- **Premium product.** `private.companion_premium_ok` treats the member subscription (`plan_key = 'monthly'`) as
  "Premium". Confirm whether companions need a separate Premium product and price.
- **Gender values outside male/female.** A KYC gender of `other` (or none) is treated like male: Premium is required
  from approval. The first-month exemption is only for KYC-verified `female`.
- **Exemption start.** The 30 days count from the first approval (`companion_profiles.first_approved_at`), once per
  person.
- **Legal review (F-12).** The Premium rule stays off until a legal approval reference is recorded.

## Before switching enforcement on

1. Each row in "awaiting" configured on staging and exercised end to end with test accounts.
2. Existing members given time and a path to verify (otherwise enforcement locks them out of likes, chat and
   bookings).
3. `docs/RENTMATE_STAGING_ANDROID_ACCEPTANCE.md` §1 passed.
