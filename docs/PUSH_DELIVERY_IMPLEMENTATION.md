# RentMate push-delivery implementation plan

Status: design checkpoint on `feat/push-delivery-pipeline`. This document does not claim that push delivery is implemented.

## Current verified baseline

- `push_devices` stores authenticated Android Expo push tokens and Chrome/Web Push subscriptions.
- Registration derives ownership from the signed-in Supabase JWT through `register_push_device`.
- Account-switch ownership transfer and old-owner read/delete isolation are covered by `supabase/tests/push_device_account_switch.sql`.
- Web `enableWebPush()` requests browser permission, subscribes the service worker, and registers the subscription with the API.
- `apps/web/public/sw.js` can display a push event and safely restrict click targets to same-origin paths.
- The web helper explicitly says there is no push sender yet. Android currently has no `expo-notifications` dependency, token lifecycle, or permission flow.
- There is no server-side event outbox, provider sender, retry worker, delivery receipt handling, or booking reminder scheduler.

## Required architecture

1. **User-controlled registration**
   - Android: add the Expo Notifications SDK supported by this repository's Expo SDK, request permission only after an explicit in-app action, obtain an Expo push token using the configured EAS project, and register it through the authenticated API.
   - Web: retain the service-worker subscription flow; add an explicit disable/unsubscribe path and reconcile subscription state after sign-in/account changes.
   - On logout, unregister only the current account's device record. Do not revoke another account's transferred endpoint.
   - Never claim an OS/browser permission is enabled until the platform reports it.

2. **Server-side event outbox**
   - Business actions write a notification event in the same database transaction as the underlying like, match, message, booking or call state change.
   - Use an opaque event ID, recipient ID, category, safe template key, minimal non-sensitive template variables, created time, attempt count, next-attempt time, and delivery state.
   - Enforce recipient ownership and category preferences in the database/worker. Nearby activity is opt-in and must not be emitted without location-discovery consent.
   - Do not put message text, exact location, OTPs, identity/verification documents, payment details, or sensitive booking information into push payloads.

3. **Provider delivery**
   - Android: send Expo push messages from the API/worker using server-side credentials/configuration; handle ticket and receipt results, retry transient failures with bounded exponential backoff, and disable permanently invalid tokens.
   - Chrome: send standards-compliant Web Push using VAPID private key held only in server environment; handle 404/410 by disabling the expired subscription; use bounded retries for transient provider errors.
   - Do not use client redirects or client-provided recipient IDs as proof of an event.
   - Use idempotency keys so worker retries cannot create duplicate business effects.

4. **Categories and defaults**
   - Preserve existing defaults: likes, matches, messages, bookings, booking reminders, calls and system enabled; nearby disabled.
   - Preferences control delivery, not whether the underlying in-app activity is recorded.
   - Include booking request/acceptance/confirmation/cancellation/status and reminder events; call/missed-call events; verification and account safety updates.
   - Keep lock-screen content generic by default (for example, “You have a new RentMate update”). Deep-link only to an authenticated, same-origin/in-app destination.

5. **Scheduling and operations**
   - Schedule booking reminders from confirmed booking times with timezone-aware calculations and idempotent event keys.
   - Recheck booking status before sending a reminder; cancel or suppress reminders after cancellation/completion.
   - Record provider response class and timestamps without logging tokens, subscription keys, private payloads, or user secrets.
   - Add bounded queue processing, dead-letter visibility, metrics, and an operator-safe replay path.

## Acceptance tests before any production enablement

- Permission denied/unsupported, permission later granted, token rotation, reinstall, logout, account switch, expired token, and multiple devices.
- Android Expo ticket/receipt success, transient failure/retry, permanent invalid token cleanup, and rate limiting.
- Chrome push success, expired subscription cleanup (404/410), transient retry, VAPID misconfiguration fail-closed, and same-origin click navigation.
- Every event category dispatches to the correct recipient and respects preferences.
- Nearby activity is never sent unless location discovery is explicitly enabled; no exact coordinates in any payload.
- No private message body, booking OTP, government ID, selfie, payment data, or sensitive verification state appears on lock screen.
- Booking reminders are timezone-correct, deduplicated, and suppressed after cancellation/completion.
- Unit, database concurrency, rollback, secret-bundle, Android build, and real Android + Chrome closed-app tests pass.

## Rollout gates

- Keep provider credentials unset and delivery disabled until provider configuration and staging-device validation are explicitly approved.
- Do not deploy, run live migrations, or send notifications to real users as part of CI.
- A green CI run for registration is not evidence of end-to-end notification delivery.
