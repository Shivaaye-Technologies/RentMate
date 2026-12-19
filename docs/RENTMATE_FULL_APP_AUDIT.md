# RentMate full app audit (Android + web), 2026-12-03

Branch `feat/platform-completion`, starting at PR #38 head `7538299` and adding five local commits (listed in §4).
Nothing was pushed, merged, deployed or migrated. This session cannot push to GitHub (proxy and API return 403), so
the commits are delivered as a git bundle. Production and staging databases were only read.

## 1. Video inspection (`40586.mp4`, 140 s, 1080×2640, recorded 17:38–17:41 IST)

Frames were sampled every 2 s (70 frames) and every one was inspected.

| Time           | Screen                                                                                      | What happens                                                                                                                                           | Problem                                            |
| -------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| 0–2 s          | Home ("rentmate.")                                                                          | Centred spinner, no cards                                                                                                                              | Feed never loads                                   |
| 2–14 s         | Chat → blank → Vibes → Chat → Chat → blank → Likes                                          | **No taps**: the selected tab changes by itself about every 2 s. Blank frames show only a centred spinner.                                             | **Critical: automatic tab switching**              |
| 14–22 s        | Likes → Notifications → Likes                                                               | Header avatar flips between the photo, the letter and an empty circle                                                                                  | Repeated remounts                                  |
| all tab frames | Bottom bar                                                                                  | Tab icons and labels drawn underneath Android's 3-button navigation bar                                                                                | **Tab bar overlaps system navigation**             |
| 24–54 s        | Profile → "Your profile is 8% complete" → Wallet (100 tokens, welcome bonus, purchases off) | Scrolling and navigation work                                                                                                                          | Profile photo blinks between photo and placeholder |
| 56–66 s        | Companionship → My bookings                                                                 | "No approved companions are listed yet"; "You have no bookings yet"                                                                                    | Empty data (expected on staging)                   |
| 68–88 s        | Preferences                                                                                 | Age steppers, "Looking for" chips, "Saved. Home now shows people who match."                                                                           | Works                                              |
| 92–96 s        | Verification                                                                                | **"Couldn't load your verification status. Try again later."** with no retry                                                                           | Staging lacks the verification migration           |
| 100–106 s      | Notifications, Settings                                                                     | Empty notifications; sign-out; delete account needs "DELETE" typed                                                                                     | Works                                              |
| 114–120 s      | Diagnostics                                                                                 | Log repeats every 1–3 s: `/api/v1/matches status 401` → `401, refreshing session` → `refresh ok` → `TOKEN_REFRESHED` → `server rejected a fresh token` | **The cause of the loop**                          |
| 122–138 s      | Likes → Around you → Chat → Around you → Chat                                               | Tabs switch again without taps; "Around you" spinner never ends                                                                                        | Same loop                                          |

## 2. Reproduced issues and root causes

1. **Automatic tab switching (critical).**
   - The staging API answers 401 to every token. Each 401 made the app force a session refresh (`authedApi.ts`).
   - Each `TOKEN_REFRESHED` gave the session context a new object.
   - `app/(app)/_layout.tsx` re-ran the 18+ declaration check whenever that object changed, and replaced the
     **whole navigator** with a spinner while the check ran. So the tabs unmounted and remounted, losing the
     selected tab.
   - The remounted screens fetched again, got 401 again, and the cycle repeated about every 2 s.
   - Confirmed server-side: the staging Supabase edge logs show a `POST /auth/v1/token` refresh from the phone
     every 2–5 s (12:07–12:09 UTC).
2. **The staging API checks tokens against the wrong place.**
   - Between 12:06 and 12:12 UTC the staging project received no `GET /auth/v1/user` from the API server; every
     call came from the phone.
   - So `rentmate-staging-api` (Render) is not verifying against `wgoscvlghavqepaojeao`. Either its
     `SUPABASE_URL`/`SUPABASE_ANON_KEY` point elsewhere, or it cannot reach Supabase.
   - The old API also turned "could not check" into 401.
   - Render deploys `rentmate-staging-api` from `staging/rentmate-android` (`af7825a`, 24 Nov), not from this
     branch.
3. **Tab bar under the Android navigation bar.** A fixed 72 px height ignored the bottom safe-area inset.
4. **Verification "Couldn't load".** Staging has none of the migrations from `20261129170000` onward, including
   `my_verification_status`. Checked read-only: only `booking_confirm_meetup` exists among the new functions. The
   screen gave a generic error with no retry.
5. **"Around you" endless spinner.** Caused by the remount loop. Also, a failed load showed an empty list instead of
   the error.

## 3. Fixes (Android)

- `src/lib/appGate.ts` + `app/(app)/_layout.tsx`:
  - the 18+ check is keyed to the **user id**, so token refreshes don't re-run it;
  - a gate that has passed never blocks the navigator again unless the answer is a definite "missing".
- `src/lib/authedApi.ts`:
  - after the server rejects a freshly issued token, 401s for the next 2 minutes return the same honest error
    without refreshing;
  - concurrent 401s share one refresh;
  - any success ends the cool-down.
- `src/lib/tabBar.ts` + `(tabs)/_layout.tsx`: tab bar height and padding add the bottom inset.
- Verification redesign (`app/(app)/verification.tsx`, `src/lib/verificationView.ts`):
  - progress card with an animated bar;
  - step cards with status chips: verified / in review / needs another try / expired / not started / status
    unavailable;
  - privacy panel;
  - "server not updated yet" message with Try again.
  - **Phone:** real Supabase Auth phone confirmation; if SMS isn't set up, the member is told so.
  - **Email:** re-sends Supabase's confirmation email.
  - **Selfie / government ID:** say plainly that the partner isn't connected. Buttons are disabled and nothing is
    marked verified.
- Nearby (`(tabs)/nearby.tsx`, `src/components/NearbyRadar.tsx`, `src/lib/nearbyView.ts`):
  - map/list toggle;
  - privacy-safe radar map: rounded distance rings with no direction (the server shares no positions, so no map
    tiles or key are needed);
  - marker preview card;
  - filters (verified, looking for, top interests);
  - "Active now" only from the server flag;
  - error with Try again.

## 4. Backend changes

- `apps/api/src/auth.ts`: Supabase Auth 4xx → 401 (invalid token). Network, 5xx or no status → **503** "Sign-in
  check is temporarily unavailable". It previously answered 401, which fed the client refresh loop.
- New migration `20261203140000_my_verification_progress.sql`:
  - each member's own per-check state, including pending / failed / expired;
  - no provider reference, ID digits, gender or adult flag;
  - test suite (7/7), rollback script and rehearsal step;
  - **not applied anywhere**.

Local commits on `feat/platform-completion` (not pushed):

| Commit          | Change                                                                   |
| --------------- | ------------------------------------------------------------------------ |
| `b8b93d1`       | fix(mobile): stop the 2-second automatic tab switching                   |
| `2d6886e`       | fix(api): a sign-in check that could not run answers 503, not 401        |
| `d61f574`       | feat(mobile): redesigned Verification with honest per-check states       |
| `d25e671`       | feat(mobile): privacy-safe Nearby map with filters and real error states |
| (this document) | docs: full app audit                                                     |

## 5. Feature status

The labels are:

- **WORKING:** exercised end to end in the video, or by tests against the real database rules.
- **PARTIAL:** works with gaps.
- **BLOCKED BY BACKEND:** the code exists, but staging lacks the migration or the API is misconfigured.
- **NOT IMPLEMENTED:** no code yet.
- **DISABLED BY POLICY:** built but intentionally switched off.

| Feature                            | Android                      | Web                          | Notes                                                                   |
| ---------------------------------- | ---------------------------- | ---------------------------- | ----------------------------------------------------------------------- |
| Sign-in, session restore, sign-out | WORKING                      | WORKING                      | Video: session restored, sign-out present                               |
| 18+ declaration gate               | WORKING                      | WORKING                      | Now survives token refreshes                                            |
| Home / Discover feed               | BLOCKED BY BACKEND           | BLOCKED BY BACKEND           | Every `/api/v1/matches` call gets 401 from the staging API              |
| Vibes                              | BLOCKED BY BACKEND           | BLOCKED BY BACKEND           | Same API                                                                |
| Nearby / map                       | BLOCKED BY BACKEND (UI done) | PARTIAL                      | Needs the API; the web Google Places map needs keys                     |
| Likes (received / sent / matches)  | WORKING (empty data)         | WORKING                      | Reads the database directly                                             |
| Chat list / direct messages        | WORKING (empty data)         | WORKING                      | No conversations to test on the device                                  |
| Booking chats                      | PARTIAL                      | PARTIAL                      | No bookings on staging                                                  |
| Companion listings / bookings      | PARTIAL                      | PARTIAL                      | "No approved companions" on staging; booking rules covered by DB suites |
| Meetup OTP check-in                | WORKING (tests)              | WORKING (tests)              | Not exercised on the device                                             |
| Calls (voice/video)                | PARTIAL                      | PARTIAL                      | Needs LiveKit configured; not in the video                              |
| Live rooms                         | DISABLED BY POLICY (mobile)  | PARTIAL                      | Live streaming was removed from mobile                                  |
| Wallet balance and ledger          | WORKING                      | WORKING                      | Video: 100 tokens, welcome bonus                                        |
| Token purchases                    | DISABLED BY POLICY           | DISABLED BY POLICY           | Purchases off until approved; sandbox code exists                       |
| Gifts                              | BLOCKED BY BACKEND           | BLOCKED BY BACKEND           | Migration `20261203100000` not on staging                               |
| Companion earnings                 | BLOCKED BY BACKEND           | BLOCKED BY BACKEND           | Same                                                                    |
| Withdrawals                        | DISABLED BY POLICY + BLOCKED | DISABLED BY POLICY + BLOCKED | Payouts off; migration `20261203110000` not on staging                  |
| Verification (phone/email)         | PARTIAL                      | PARTIAL                      | Real flows; SMS provider not confirmed; status RPC missing on staging   |
| Verification (selfie/ID/age)       | NOT CONNECTED                | NOT CONNECTED                | No KYC vendor; enforcement stays off                                    |
| Profile editing / completion       | WORKING                      | WORKING                      | Video: 8% complete, task list                                           |
| Preferences                        | WORKING                      | WORKING                      | Video: saved                                                            |
| Notifications list                 | WORKING (empty)              | WORKING                      | Push delivery not enabled                                               |
| Settings / delete account          | WORKING                      | WORKING                      | Typed confirmation                                                      |
| Report / block / SOS               | WORKING (tests)              | WORKING (tests)              | Not exercised in the video                                              |
| Admin screens                      | NOT ON ANDROID (by design)   | WORKING (tests)              | Admin MFA enforced                                                      |

The web uses the same server-authoritative rules: the same database functions, plus a shared verification module
the Android app imports. The web API client does not force session refreshes; a 401 shows "session expired". On a
misconfigured server that wording is misleading. This is listed as a follow-up.

## 6. Tests run (this session)

| Command                                                                                                    | Result                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check` (policy, Prettier, ESLint, typecheck, API/web tests, DB suites, web build, bundle secrets) | exit 0. API 238/238 (18 files). Web 364/364 (36 files). DB suites 45/45 fully ok, incl. `verification_progress` 7/7. Web build ok. Browser bundle secret scan ok. |
| Mobile `vitest`                                                                                            | 148/148 (20 files), incl. new: app gate 4, refresh breaker 3, tab bar 2, verification view 6, nearby view 5                                                       |
| Mobile `tsc --noEmit`, ESLint                                                                              | clean                                                                                                                                                             |
| `npm run export:android`                                                                                   | ok (Hermes bundle 5.7 MB, 1,532 modules)                                                                                                                          |
| Mobile `check:bundle-secrets`, `check:native`                                                              | ok                                                                                                                                                                |
| `npm run test:db:concurrency` (PostgreSQL 16)                                                              | exit 0, 15 ok                                                                                                                                                     |
| `npm run test:rollback`                                                                                    | exit 0, 33 rollback stages (after the change below)                                                                                                               |
| `npm run test:hooks`                                                                                       | 21/21                                                                                                                                                             |
| `npm audit --omit=dev`                                                                                     | 0 vulnerabilities                                                                                                                                                 |
| `npm audit` (incl. dev)                                                                                    | 1 critical: dev-only `cross-spawn` via ESLint (lockfile fix prepared earlier, not applied)                                                                        |
| On-device / real-browser tests                                                                             | **not run** (no device or browser access from this session)                                                                                                       |

**Rollback rehearsal flake (pre-existing, not fixed).** In a first full run, `verification_eligibility.sql` was also
listed in the new step's suites. It then failed in 2 of 11 cumulative stages: the companion approval reported
"Verify your government_id". The same stages passed when run alone, and passed with the same preceding suites in a
probe. So the failure depends on order or timing inside the long rehearsal process, not on
`my_verification_progress`. The suite still runs in its own step (20261203090000) and in `test:db`. It was removed only
from the new step's list. Follow-up: make the suite's vendor-event timestamps strictly increasing instead of relying
on `clock_timestamp()`.

## 7. Remaining dependencies (need the owner)

1. **Staging API configuration (infrastructure; not changed):**
   - point `rentmate-staging-api` `SUPABASE_URL`/`SUPABASE_ANON_KEY` at `wgoscvlghavqepaojeao`;
   - deploy an API build that includes these fixes. Render currently tracks `staging/rentmate-android`.
   - Until then, Discover, Vibes, Nearby and every `/api/v1` call fail on staging.
2. **Staging migrations `20261129170000` → `20261203190000`:** need approval, a fresh backup, the staging ledger and
   the `contact_guard_v2` alias recorded first (`RENTMATE_MIGRATION_RECONCILIATION.md`). The exact order and
   dependencies are in `docs/DEPLOYMENT_MIGRATION_ORDER.md`. `20261203160000_booking_messages_page` must be applied
   before either app build from this branch is deployed.
3. **Providers:**
   - SMS sender for phone OTP (and DLT registration);
   - KYC/liveness vendor;
   - Razorpay sandbox keys;
   - Google Maps keys (web);
   - Firebase/VAPID for push;
   - LiveKit for calls.
4. **Approvals:** live payments, payouts, verification enforcement, the Premium rule (all off).

## 8. Needs real-device testing

- Tab stability: leave each tab open for 60 s with the staging API still misconfigured. Expect no switching and one
  error message.
- Tab bar on 3-button and gesture navigation.
- The phone OTP flow once SMS is configured.
- The Nearby radar on small (360 dp) and large screens.
- Calls with LiveKit.
- Android back button on every stack screen.
