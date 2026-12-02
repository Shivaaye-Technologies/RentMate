# RentMate web launch audit

Date: 2026-12-01. Prepared on a local integration branch; nothing is committed upstream, pushed or deployed.

## 1. Repository and branch state

- Repository: `Shivaaye-Technologies/RentMate`. The session can read and fetch it, but pushing and API writes return
  403 because the repository is not in this session's authorised set.
- The working directory named in the brief (`~/RentMate-push-delivery`) does not exist in this environment, so the
  user's worktrees were not touched. The work was done in a separate worktree, `/home/claude/RentMate-web`, on local
  branch `web/maps-booking-location`.
- The web work is split across two unmerged stacks on GitHub:
  - Stack A: `feature/rentmate-round5` → `fix/irl-public-place-proposal` → `fix/remove-demo-mode` →
    `feat/companion-navigation-entry` → `feat/topbar-token-balance`, plus `feat/companion-role-badge`.
  - Stack B: `13156bc` → `fix/token-booking-fail-closed` → `feat/web-token-booking-lifecycle`
    (`feat/web-launch-readiness` is in it), and `feat/push-notification-foundation` → `feat/push-delivery-pipeline`.
- Integration branch = `feat/topbar-token-balance` + `feat/companion-role-badge` + `feat/web-token-booking-lifecycle` +
  `feat/push-delivery-pipeline`. These are local merge commits only.
- Three fixes were needed to make the combined branches pass `npm run check`. Each branch passes on its own; the
  failures only appear once they are combined.
  1. `apps/web/src/App.tsx` sign-out merge conflict: kept push-device cleanup, dropped the retired demo-mode state.
  2. Two migrations both had version `20261130100000` (`disable_demo_mode` and `push_device_registry`). The push one
     was renamed to `20261130110000_push_device_registry.sql`. **If either file was already applied to a staging
     database, rename in coordination with that database's migration history.**
  3. `market.test.ts` fixture was missing the now-required `priceTokens` field. Only the fixture changed; the
     assertions did not.

## 2. What already exists and was reused

| Area                                                                  | Status                              | Where                                                   |
| --------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------- |
| Email + password auth, sessions, sign-out                             | Working                             | `AuthScreen.tsx`, Supabase Auth                         |
| 18+ declaration, age attestation                                      | Working                             | migrations `age_attestation`, `declare-age`             |
| Discover, likes, special likes, matches, chat                         | Working                             | `DiscoverHub`, `LikesView`, `Chat`                      |
| Contact-detail guard (DB + client)                                    | Working                             | `contact_info_guard`, `contact_guard_v2`                |
| Companion profiles, services, availability, bookings                  | Working                             | `market/*`, marketplace migrations                      |
| Booking OTP check-in, no-show refunds, disputes                       | Working                             | `booking_otp_release`, `CheckInPanel`                   |
| Token wallet ledger, holds, settlement, reversal                      | Working (sandbox)                   | `token_wallet`, `booking_token_holds`                   |
| Pricing/tax versions with effective dates, two-person approval, audit | Working                             | `financial_config_versions`, `FinancialConfigAdmin.tsx` |
| Voice/video calls (LiveKit), live rooms                               | Working when LiveKit is configured  | `rtc/*`, `live/*`                                       |
| Reports, blocks, suspensions, appeals, admin MFA, staff tiers         | Working                             | moderation and admin migrations                         |
| Push device registry + browser Web Push subscription                  | Foundation only; no delivery        | `push_device_registry`, `notify.ts`                     |
| Map tab (city counts, privacy-first)                                  | Working; now includes Google Places | `MapView.tsx`                                           |

## 3. Built in this round: Google Maps, booking location and navigation

| Piece                                                                                                                                                                                               | Files                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Server proxy for Places API (New) and Routes API; key stays on the server                                                                                                                           | `apps/api/src/places/google.ts`, `routes.ts`                   |
| Server-verified booking place: browser sends only a place ID; the API looks it up with Google, refuses stays/homes/closed places                                                                    | `POST /api/v1/bookings/:id/place`                              |
| Database: place columns on bookings, proposals, append-only history, participant checks, change rules, confirmation on accept, 30-day coordinate purge                                              | `supabase/migrations/20261201100000_booking_meeting_place.sql` |
| `NearbyPlacesMap`, `PlaceSearch`, `PlaceDetails`, `BookingLocationPicker`, `BookingMeetingMap`, `RoutePreview`, `OpenInGoogleMaps`, `LocationPermissionManager` (+ `MapCanvas`, `CallMeetingPlace`) | `apps/web/src/maps/`                                           |
| Booking form uses the picker                                                                                                                                                                        | `Marketplace.tsx`                                              |
| Each booking shows the same place, map, route, navigation, change suggestions and history to both participants                                                                                      | `BookingsList.tsx`                                             |
| In a call: the agreed booking place (never live location), navigation in a new tab                                                                                                                  | `CallScreen.tsx`                                               |
| Map tab: nearby public places                                                                                                                                                                       | `MapView.tsx`                                                  |
| CSP and Permissions-Policy allow Google Maps and `geolocation=(self)`                                                                                                                               | `render.yaml`                                                  |

How the privacy and safety requirements are met:

- **When location is requested.** The browser asks for location only when the member taps "Use my location".
  Typing an area always works without it.
- **How location is handled.** The point stays in memory. It is sent only in request bodies, never in URLs or logs, and
  is never stored, shared, or tracked in the background. A call never reads GPS.
- **Who can set coordinates.** Only the API can save coordinates, using Google's own lookup and the `places` secret.
  Members cannot update bookings or insert proposals; tests check this.
- **Who can change a place.** Only the two participants can propose a place. The proposer cannot accept their own
  suggestion. Changes stop once the booking starts. Every decision is written to an append-only history, both sides
  see it in the booking chat, and notifications never include the address.
- **Which places are allowed.** Public types only. Hotels, other stays, homes and street addresses are refused.
- **Google data and caching.** Ratings, hours and photos appear only when Google returns them, with attribution.
  Coordinates are cleared 30 days after the booking.

## 4. Gaps against the launch brief

Each of these blocks launch, needs a decision, or needs an external provider. None has been faked.

| Requirement                                                              | Status                                                                    | What is needed                                                                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Phone OTP for all users                                                  | **Not built**                                                             | An SMS provider (e.g. MSG91 or Twilio through Supabase Phone Auth) and a DLT-registered sender ID for India |
| Email OTP                                                                | Partial: email confirmation link exists                                   | Decide whether a code is required in addition to the link (Supabase email OTP template)                     |
| Selfie/liveness for all users                                            | **Not built**                                                             | A liveness/KYC vendor (e.g. HyperVerge, IDfy, Digio), a DPIA, and consent copy                              |
| Government ID + age verification for companions                          | **Not built**; admin approval only                                        | KYC vendor or DigiLocker; data-retention policy                                                             |
| Female companions first month free, male companions Premium from day one | **Not built**                                                             | Legal review: pricing by gender may be challenged as discriminatory. The founder must confirm in writing    |
| Companion withdrawals                                                    | **Off by standing rule** ("never enable withdrawals or creator payouts")  | Explicit founder approval, a payout provider, KYC and tax review                                            |
| Gifts                                                                    | **Not built**; conflicts with "tokens are non-transferable"               | Product and legal decision                                                                                  |
| Web token purchases                                                      | **Not built** (Play Billing is Android only)                              | A payment provider (e.g. Razorpay) with server-verified webhooks; sandbox first                             |
| Push delivery (outbox, retries, receipts, Chrome Web Push)               | Registry and subscription only                                            | Finish `feat/push-delivery-pipeline`; VAPID keys; approval to send                                          |
| Google Maps keys and billing                                             | Code ready, **no keys**                                                   | GCP project, billing, two restricted keys, quota caps (section 5)                                           |
| Google terms on storing place name and address                           | Coordinates purged at 30 days; name and address are kept with the booking | Legal review of Maps Platform Terms for booking records                                                     |
| Responsive tests on real devices                                         | Not run                                                                   | Manual pass on desktop, tablet and phone (checklist)                                                        |

## 5. Google Maps Platform setup (founder)

1. Create a GCP project with billing and set budget alerts.
2. Enable these APIs: Maps JavaScript API, Places API (New), Routes API.
3. Create a **browser key**:
   - restrict it by HTTP referrer to the web domain(s) and `http://localhost:5173/*` for development;
   - restrict its API access to the Maps JavaScript API;
   - set it as `VITE_GOOGLE_MAPS_BROWSER_KEY`.
4. Create a **server key**:
   - restrict its API access to Places API (New) and Routes API;
   - restrict it by IP if Render provides static egress IPs;
   - set it as `GOOGLE_MAPS_SERVER_KEY` on the API service only.
5. Generate a 48+ character random value. Set it as `PLACES_DB_SECRET` on the API, and once in the database with
   `select private.set_integration_secret('places', '<value>');`.
6. Set per-day quota caps on each API. The API also rate-limits members to 40 map calls a minute.
7. Pricing: rating and opening-hours fields put Places requests in a higher SKU. Remove those fields from
   `SUMMARY_FIELDS` if cost matters more than showing them.
