# Web Launch Readiness Execution Plan

Status: **BLOCKED — implementation and external approvals are incomplete**
Target: supervised staging first; no production rollout from this branch.

This document is an execution gate, not a claim that launch requirements are complete.

## Non-negotiable safety invariants

- Signup must not create an active/discoverable profile until the server verifies required email, phone OTP, two distinct profile photos, face-liveness and adult eligibility.
- A browser checkbox, client-side route guard, profile badge, or uploaded selfie alone is not proof of identity, age, or liveness.
- Companion eligibility additionally requires provider-backed government-ID and age verification, approved subscription eligibility, and server-side checks before listing, availability, booking acceptance, or withdrawal.
- Request camera, location and notification permissions only with a clear purpose and at the point of use. The OS/browser controls the final grant. Never spoof permission state or silently collect precise location.
- Nearby discovery uses a 100-mile maximum radius only after explicit location consent. Persist minimum location precision, protect coordinates with RLS/server filtering, and return approximate distance only. Never put coordinates in push payloads.
- Push preferences may default to enabled, but users can opt out per category and Android/Chrome permission must still be granted by the user.
- Payment verification is server-to-server. Never credit tokens from a client success redirect. Enforce idempotency, signed webhooks, reconciliation, immutable ledger entries and sandbox/production separation.
- Keep cash conversion, transfers, gifts, withdrawals and payouts disabled until their separate policy, legal, tax, provider and founder approvals are recorded.
- Never use real customer accounts for test transactions. Use dedicated synthetic staging accounts and sandbox provider credentials only.

## Launch workstreams and acceptance evidence

### 1. Signup and verification
- Select and contract an India-capable phone OTP vendor; record DLT/template, sender, pricing, delivery and retention decisions.
- Select and contract an adult-age / government-ID / face-liveness vendor; record consent language, data residency, biometric retention/deletion, false-reject/manual-review path, webhook signature validation and service terms.
- Add provider-backed verification state machine with server-only transitions, expiry/retry limits, audit events and fail-closed checks.
- Require two distinct approved photos before activation; reject duplicates, unsupported types, oversized images and moderation failures. Preserve EXIF stripping and private storage.
- Acceptance: tests prove every onboarding bypass fails (direct API, stale session, modified client state, replayed webhook, incomplete photo set, failed/expired verification).

### 2. Location and discovery
- Add a just-in-time permission explanation and browser/device permission handling.
- Store consent timestamp, purpose, precision and revocation; stop location refresh after revocation.
- Enforce 100-mile radius on the server using consented current coordinates; never trust a client-supplied radius to widen access.
- Acceptance: geospatial boundary tests, permission-denied tests, revocation tests, RLS tests, and exact-coordinate non-disclosure tests.

### 3. Notifications
- Add per-category preferences for likes, matches, messages, nearby activity, booking requests/confirmations/changes/cancellations/reminders, calls, verification and safety.
- Add device registrations, server-side notification outbox, idempotent delivery, retry/backoff, expired-token cleanup and deep links.
- Android: Expo push registration, notification channels, foreground/background handling and lock-screen-safe payloads.
- Chrome: service worker, VAPID subscription, server-side Web Push delivery while the site is closed.
- Acceptance: end-to-end tests for all event types, preference opt-out, permission denied, logout/device removal, duplicate events and expired endpoints.

### 4. Payments and token ledger
- Select the provider and payment methods with India availability, settlement, refunds, chargebacks, webhook and marketplace terms reviewed.
- Configure sandbox credentials only in staging secret storage. Do not put credentials in source, client bundles, logs or chat.
- Implement server-created payment intents/orders, signed webhook verification, idempotent fulfillment, refund/reversal paths and reconciliation.
- Keep existing database policy locks intact until required approvals explicitly permit a specific feature.
- Acceptance: sandbox success/failure/pending/duplicate/reordered webhook/refund/timeout tests and ledger invariants. No real charge in CI.

### 5. Booking, calls and notification lifecycle
- Verify customer request, companion accept/decline, token hold, cancellation/refund policy, reminders, meetup OTP, settlement and dispute/review paths.
- Verify voice/video provider configuration and two-party join/leave/block behavior in staging.
- Verify reminder scheduling, cancellation and rescheduling are idempotent and timezone-correct.

### 6. Prachi/Yash staging workflow
- Do not use either profile until the founder confirms both are dedicated staging test accounts and authorizes their use.
- Ensure Yash is the non-demo account; do not use demo profiles.
- Verify Prachi is provisioned as a companion only after all companion checks are completed through the test provider or an explicitly documented provider test fixture.
- Use sandbox token/payment paths only. Record booking IDs, event IDs and test evidence without exposing personal data.

### 7. Independent reviews and real devices
- Obtain independent penetration test covering auth, RLS, storage, verification webhooks, push endpoints, payment webhooks, booking concurrency and account deletion.
- Obtain India legal/privacy review covering DPDP, biometric/identity processing, location consent, marketplace/companion terms, grievance handling, consumer disclosures, tax and payment flows.
- Run Android physical-device tests and Chrome desktop/mobile tests on real networks, including permission denial/revocation, background push, camera/liveness and payment sandbox.
- Record findings, owners, remediation commits and retest evidence. Do not mark review complete based on automated CI alone.

## External decisions and credentials still required

| Dependency | Required owner input | Do not substitute |
|---|---|---|
| Phone OTP vendor | Vendor, contract, budget, DLT registration/templates, credentials | Email OTP or mock SMS |
| Identity/age/liveness vendor | Vendor, contract, privacy terms, sandbox credentials | Self-declared age or selfie upload |
| Payment provider | Approved provider, business KYC, sandbox credentials, webhook setup | Client-side payment success |
| Android push | Expo/EAS push project configuration and credentials | In-app notification list |
| Chrome push | VAPID public/private keys and service-worker origin | Page-visible browser alerts |
| Legal/privacy | Independent India counsel and written review | Engineering assertion |
| Security | Independent tester and written scope/report | Passing unit tests |
| Test accounts | Explicit confirmation of dedicated staging accounts and authorization | Existing real profiles |

## Release decision

A launch is permitted only after:
1. All mandatory implementation tests pass on the release candidate.
2. All external dependencies above have documented owners and approvals.
3. Staging end-to-end and real-device evidence is attached.
4. Independent security and legal/privacy reviews have no unresolved launch-blocking findings.
5. Founder explicitly approves production deployment and any production migration/payment switch.

Until then this remains a staging-only draft. No production deployment, database migration, real payment, payout, or account mutation is authorized by this document.
