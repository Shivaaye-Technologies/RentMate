# RentMate web release checklist

Tick each line with evidence (command output, screenshot or link). "Done" means it was actually run.

## A. Automated (run on 2026-12-01, local integration branch `web/maps-booking-location`)

- [x] `npm run check` exit 0. This covers:
  - policy guard
  - Prettier
  - ESLint
  - TypeScript (all workspaces)
  - API tests (202)
  - web tests (305)
  - demo script tests
  - `test:db` (all PGlite suites, including `booking_meeting_place.sql` 21/21)
  - production web build
  - bundle-secret scan (10 server secrets absent)
- [x] `npm run test:rollback` exit 0 (meeting-place rollback rehearsed, then re-applied)
- [x] `npm run test:db:concurrency` on PostgreSQL 16: 11 checks ok
- [ ] CI on GitHub (CodeQL, dependency review), not run because nothing is pushed
- [x] `npm audit --omit=dev`: 0 vulnerabilities

## B. Configuration (founder)

- [ ] GCP project, billing, budget alerts. APIs enabled: Maps JavaScript, Places (New), Routes
- [ ] Browser key: referrer-restricted, Maps JavaScript API only → `VITE_GOOGLE_MAPS_BROWSER_KEY`
- [ ] Server key: Places (New) + Routes only → `GOOGLE_MAPS_SERVER_KEY`
- [ ] `PLACES_DB_SECRET` set on the API and via `private.set_integration_secret('places', …)`
- [ ] Migrations applied to staging in the order of `docs/DEPLOYMENT_MIGRATION_ORDER.md` (incl.
      `20261130110000_push_device_registry` rename and `20261201100000_booking_meeting_place`), after the staging
      ledger records the `contact_guard_v2` alias
- [ ] `20261203160000_booking_messages_page` applied **before** deploying this website build (its booking chat has no
      fallback); `20261203190000_booking_messages_after` applied in the same window
- [ ] Booking chat on staging: open a booking chat on the website and on Android with the same booking; send from each;
      turn Wi-Fi off and on, background the Android app and return; both show the same messages in the same order
- [ ] Contact filter on staging: the seven ordinary messages in `docs/CONTACT_FILTER_POLICY.md` send; "98765" then
      "43210" is refused
- [ ] Android download section still says "coming soon" (no approved release in `release/android-release-trust.json`)
- [ ] `CORS_ORIGINS`, CSP `connect-src`, Supabase redirect URLs updated for the real domain

## C. Manual: Google Maps and bookings (staging, test accounts, sandbox tokens)

- [ ] Map tab, no permission. Typing an area lists places. "Use my location" prompts the browser only when tapped,
      and Deny shows the manual search message.
- [ ] Categories, radius, search, list/map toggle and pins work. Ratings and hours appear only when Google has them,
      with photo attribution and "from Google Maps".
- [ ] Booking form:
  - [ ] picking a cafe shows name, address and pin;
  - [ ] "Type a place" works without coordinates;
  - [ ] a hotel cannot be chosen, and the API refuses it with 400.
- [ ] Companion sees the proposed place and map, and can suggest another place. The member sees the suggestion and
      can accept or keep the current place. History lists each step, and the booking chat shows system messages.
- [ ] After the companion accepts the booking, both sides see "Confirmed meeting place" with the same pin.
- [ ] Route preview shows time and distance for Car, Bike, Transit and Walk. "Navigate in Google Maps" opens the app
      or a new tab, and RentMate is still open on return.
- [ ] During a call, "Meeting place" shows the agreed booking place with no live location. Directions open in a new
      tab and the call continues.
- [ ] A third account cannot see another booking's place or history. Manual `update bookings` from the browser
      console fails.
- [ ] Notifications for place changes say "Open RentMate…" and contain no address.

## D. Responsive

- [ ] Desktop (1440 px), tablet (768 px), phone (390 px):
  - [ ] map, lists, booking form and call panel fit;
  - [ ] no horizontal scroll;
  - [ ] buttons reachable;
  - [ ] keyboard and screen-reader labels present.

## E. Blockers before public launch (see RENTMATE_WEB_LAUNCH_AUDIT.md §4)

- [ ] Phone OTP, email OTP, selfie/liveness for all users
- [ ] Government ID and age verification for companions
- [ ] Companion Premium rules (legal review of gender-based pricing)
- [ ] Web payments with server-verified webhooks (sandbox first)
- [ ] Push delivery (approval required to send)
- [ ] Withdrawals (standing rule: off until explicitly approved)
- [ ] Legal review: privacy policy, terms, Google Maps Platform terms for stored place details, tax
