# RentMate integration review: web/maps-booking-location

Reviewed 2026-12-01. Nothing was committed to the canonical repository, pushed, merged, deployed or migrated.
Production was not contacted. Staging was read only.

## 0. Preserved deliverables (unchanged)

| File                                                                                      | sha256                                                             |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `rentmate-web-integration.bundle` (head `f198192`; needs `ecc06f5`, `13156bc`, `0670f81`) | `7d2766a62675d0ac95f64dedbd03dfe73d3552d461c59a94d82966dde5600782` |
| `rentmate-web-maps.patch` (applies cleanly on `f198192`)                                  | `a99ec9a489eb6929eaf1e8f9b268025a4438d789b0e4a6220ac143ea0297c21a` |

New this round, as **separate** files; the deliverables above were not regenerated:

- `rentmate-web-maps-review-fixes.patch` applies on top of the maps patch. It contains the review fixes in §3 and
  these three documents.
- `recovered-from-staging/20261128110000_no_show_respects_meetup_evidence.sql` (see the reconciliation document).

## 1. The three local merge commits

All three were made with `git merge --no-edit` on local branch `web/maps-booking-location`, which started at
`origin/feat/topbar-token-balance` (`0670f81`). For each merge, every file changed by only one side is byte-identical
to that side. Only files changed by both sides differ (shown below).

### 1.1 `6705502`: merge `feat/companion-role-badge`

- **Parents:** `0670f81` (topbar-token-balance) and `247484f` (companion-role-badge). Merge base `ecc06f5`.
- **Files changed relative to the first parent:** `apps/web/src/market/Marketplace.tsx` (+1: "Companion" pill) and
  `market.test.ts` (+1 assertion).
- **Why it was needed:** the badge branch is a sibling of topbar, not part of it.
- **Discarded or replaced behaviour:** none. There were no conflicts.
- **Existing functionality:** preserved.

### 1.2 `99b3798`: merge `feat/web-token-booking-lifecycle`

- **Parents:** `6705502` and `2ecbd7e`. Merge base `13156bc`: the branch is on stack B and lacked all of stack A's
  work.
- **Files changed:** six files under `apps/web/src/market/`: `BookingsList`, `CompanionDashboard`, `Marketplace`,
  `market.test`, `marketData`, `marketText`. +240/−29.
- **Brings in:**
  - token quotes and the fail-closed booking form;
  - the hold lifecycle display;
  - optional token prices for companion services;
  - quote-bound idempotency keys.
- **Discarded or replaced behaviour:** none. Git merged it automatically, but its own test fixture lacked the new
  `priceTokens` field. That broke one test, which the maps patch fixes by adding `priceTokens: ""`. The assertions
  did not change.
- **Existing functionality:** preserved. Meetup OTP check-in (`CheckInPanel`) and the contact guard are unchanged.

### 1.3 `f198192`: merge `feat/push-delivery-pipeline`

- **Parents:** `99b3798` and `a7475a1`. Merge base `13156bc`.
- **Files changed:** 22: push API routes, store and payload; `sw.js`; Settings preferences; `notify.ts`;
  `profile.ts`; two migrations; the push SQL suite; `test-db.mjs`; docs.
- **The one conflict** was `apps/web/src/App.tsx` `signOut()`:
  - topbar's side had removed demo mode (`fix/remove-demo-mode`) and called `supabase.auth.signOut()`;
  - the push side called `setDemoIds([])`, then `disableWebPush()`, then signed out.
  - **Resolution:** keep the push side's `disableWebPush()` in `try`, a warning on failure, and `signOut()` in
    `finally`. Drop only `setDemoIds([])`: demo mode no longer exists, and keeping it fails typecheck.
  - Result: sign-out still always completes, and the browser push device is revoked first.
- **Auto-merged:**
  - `profile.ts`: adds the booking, reminder, call, nearby and system preference keys;
  - `test-db.mjs`: keeps both `demo_mode_disabled.sql` and `push_device_account_switch.sql`.
- **Discarded:** only the demo-ID reset described above.
- **Existing functionality:** preserved.

### 1.4 Android push registration

- No branch on GitHub contains Android client push registration: no `expo-notifications`, `getExpoPushTokenAsync` or
  `register_push_device` under `apps/mobile`.
- The server side **does** accept Android Expo tokens: `push/routes.ts` AndroidInput, and the
  `register_push_device` RPC. The merge kept all of it.
- If Android registration exists, it is only in a local worktree (for example `~/RentMate-Android`), which this
  session cannot see. Push it to its own branch before integrating, so it is not lost.

### 1.5 Demo-mode removal, role badge, token lifecycle, push delivery

| Item                                                                                     | State after integration                                                            |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Demo-mode removal                                                                        | Present: migration `disable_demo_mode`, suite `demo_mode_disabled.sql`, UI removed |
| Role badge                                                                               | Present                                                                            |
| Token booking lifecycle                                                                  | Present                                                                            |
| Push device registry, preferences, Web Push subscribe/unsubscribe, safe payload contract | Present; delivery is still not built (see the remaining-work document)             |

## 2. Google Maps implementation review

| Area                                    | Finding                                                                                                                                                                                                                                                                           | Status                                                                                   |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Places (New) and Routes proxy           | Server key only in `GOOGLE_MAPS_SERVER_KEY`. Field masks are fixed. Errors mapped to 404/429/502 without Google's text. 8 s timeout.                                                                                                                                              | OK                                                                                       |
| Key handling                            | Server key and `PLACES_DB_SECRET` are in `SECRET_KEYS` (redacted) and in the bundle scan: 10 secrets absent from `dist`. The browser key is public by design and must be referrer-restricted.                                                                                     | OK                                                                                       |
| Place ID verification                   | ID regex, then Google Place Details on the server; only Google's name, address, coordinates and type are saved. A body with `lat`/`lng` is rejected (strict schema).                                                                                                              | OK                                                                                       |
| Proposal and acceptance                 | DB functions: participant check under row lock; the proposer cannot accept their own suggestion; one pending suggestion; no changes after the start; confirmation on accept.                                                                                                      | OK                                                                                       |
| IDOR                                    | Proposals and history are under participant-only RLS. `bookings` has no UPDATE grant, and the propose function needs the API secret. 24 DB assertions, including stranger and direct-write cases.                                                                                 | OK                                                                                       |
| Append-only history                     | A trigger raises on UPDATE or DELETE, even for the table owner. Tested.                                                                                                                                                                                                           | OK                                                                                       |
| Same view for both participants         | Both read the same booking columns and history.                                                                                                                                                                                                                                   | OK (manual test pending)                                                                 |
| Navigation handoff                      | Fixed host `https://www.google.com/maps/dir/?api=1…`; nothing taken from content is used as a redirect.                                                                                                                                                                           | OK                                                                                       |
| Call screen                             | Shows only the next booking's agreed place, labelled "not anyone's live location". GPS is never read. Maps opens in a new tab.                                                                                                                                                    | OK                                                                                       |
| Notification privacy                    | Notifications say "Open RentMate…" with no address. Push payload titles are generic.                                                                                                                                                                                              | OK. Note: booking **chat system messages** include the place name; they are in-app only. |
| Logs                                    | Coordinates are sent only in POST bodies. The API logs only error messages, never bodies. Render access logs keep URLs, which carry no coordinates.                                                                                                                               | OK                                                                                       |
| Cost and abuse                          | **Was** 40/min per IP. **Fixed:** per-member 40/min plus 600/day for places, 20/min plus 100/day for booking places. Still in memory per instance, so set daily quotas in Google Cloud as the hard cap.                                                                           | Fixed                                                                                    |
| Custom places                           | **Was** contact-guard only; the change flow on the booking card had no home-address check. **Fixed:** API rejects home-address patterns (400), and the picker checks too. Custom places never carry coordinates (DB constraint).                                                  | Fixed                                                                                    |
| Untrusted links                         | **Was** `href={a.uri}` from Google photo attributions. **Fixed:** https-only (`safeExternalUrl`).                                                                                                                                                                                 | Fixed                                                                                    |
| API failures                            | Every component shows loading, empty and error states. Unconfigured maps answer 503 and the UI says so.                                                                                                                                                                           | OK                                                                                       |
| Coordinate purge                        | **Was wrong:** cleared 30 days after the booking _ended_. **Fixed** by migration `20261201110000`: cleared 30 days after Google returned them (`meeting_coords_cached_at`), for proposals too. The UI re-reads the pin from Google by place ID for open bookings, in memory only. | Fixed                                                                                    |
| Attribution                             | **Was** plain text "from Google Maps". **Fixed:** a dedicated "Google Maps" attribution (unmodified text, Roboto, grey) under every Places list or detail shown without a map. The interactive map carries Google's own attribution. Photo author attributions with links.        | Fixed; replace with the official logo before launch                                      |
| **Retention of place name and address** | Not fixed. **Open decision.**                                                                                                                                                                                                                                                     | See below                                                                                |

### Google terms, verified 2026-12-01

- The Google Maps Platform Service Specific Terms page was last modified 2026-10-15. Places API (Legacy and New),
  section 14.3: latitude and longitude may be cached for up to **30 consecutive calendar days**, then must be
  deleted.
- Section A.3: **place IDs** may be cached indefinitely.
- Places policies:
  - content must not be pre-fetched, cached or stored beyond those exceptions;
  - attributions for place details, photos and reviews must be retrieved and shown;
  - Places data shown without a Google map needs the Google logo or attribution.
- The Maps JavaScript policies state that persisting a place **name** outside the user session counts as scraping.

**Conclusion:** the purge fix makes the coordinates compliant. It does **not** make the stored
`meeting_place_name`/`meeting_place_address`, the `meeting_point` text, the proposal and history rows, or the chat
system messages compliant. All of those keep Google's name and address indefinitely.

The strict compliant design keeps only `place_id`, plus coordinates for up to 30 days. Names and addresses are then
read live from Google each time a booking is shown, which costs a Places call per view. History and chat would say
"meeting place changed" without the name. Safety reviews would rely on the place ID plus a live lookup.

**Decision needed (founder + counsel):** either adopt the strict design (a follow-up migration plus UI change), or get
written confirmation from Google or counsel that a safety audit trail may keep the name. Do not launch publicly
before this is settled.

## 3. Fixes made in this review (`rentmate-web-maps-review-fixes.patch`)

- `supabase/migrations/20261201110000_meeting_place_coordinate_retention.sql`: `meeting_coords_cached_at`; purge
  30 days after caching. Rollback updated and rehearsed.
- `supabase/tests/booking_meeting_place.sql`: 24 checks, including future bookings, proposals, and the "29 days kept"
  case.
- `apps/api/src/places/routes.ts`: per-member limits, daily caps, home-address rejection. Tests cover both, including
  "limits each member, not each IP".
- `apps/web/src/maps/GoogleAttribution.tsx` (attribution + `safeExternalUrl`), plus `PlaceDetails`, `NearbyPlacesMap`,
  `LocationPermissionManager`, `BookingLocationPicker` (home-address check) and `BookingMeetingMap` (live pin after
  purge). Styles and tests included.

## 4. Automated results (integration tree with both patches applied, 2026-12-01)

| Check                                                                                                             | Result                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check` (policy, Prettier, ESLint, typecheck, tests, DB suites, production web build, bundle-secret scan) | exit 0. API 221, web 307, `booking_meeting_place.sql` 24/24, 10 server secrets absent                                                                           |
| `npm run test:rollback`                                                                                           | exit 0                                                                                                                                                          |
| `npm run test:db:concurrency` (PostgreSQL 16)                                                                     | exit 0, 11 ok                                                                                                                                                   |
| `npm audit --omit=dev`                                                                                            | 0 vulnerabilities                                                                                                                                               |
| `npm audit` (incl. dev)                                                                                           | **1 critical**: `cross-spawn` 7.0.6 via ESLint (dev tooling; Windows batch-file injection, GHSA-ghv9-86vm-4v8m). Fix with `npm audit fix` in a separate commit. |
| Manual browser tests                                                                                              | **Not performed** (plan in the remaining-work document)                                                                                                         |

## 5. Importing into the canonical repository

Use a **new worktree** of the canonical clone, not the Termux worktree. Do not apply anything to
`~/RentMate-push-delivery` or `~/RentMate-Android`.

```bash
# 0. Put the files in one folder, e.g. ~/rentmate-import, and verify them
cd ~/rentmate-import
sha256sum rentmate-web-integration.bundle rentmate-web-maps.patch rentmate-web-maps-review-fixes.patch
#   expect 7d2766a6…0782 and a99ec9a4…c21a for the first two (see §0)

# 1. Canonical clone: fetch the branches the bundle needs
cd ~/RentMate                       # canonical clone of Shivaaye-Technologies/RentMate
git fetch origin
git bundle verify ~/rentmate-import/rentmate-web-integration.bundle

# 2. Import the three merge commits as a local branch and check it out in its own worktree
git fetch ~/rentmate-import/rentmate-web-integration.bundle web/maps-booking-location:web/maps-booking-location
git worktree add ../RentMate-maps-review web/maps-booking-location
cd ../RentMate-maps-review
git log --oneline -4                # expect f198192, 99b3798, 6705502, a7475a1

# 3. Apply both patches to the index (nothing is committed)
git apply --check --index ~/rentmate-import/rentmate-web-maps.patch
git apply --index ~/rentmate-import/rentmate-web-maps.patch
git apply --check --index ~/rentmate-import/rentmate-web-maps-review-fixes.patch
git apply --index ~/rentmate-import/rentmate-web-maps-review-fixes.patch
git status --short | head -60       # expect the rename 20261130100000 -> 20261130110000_push_device_registry

# 4. Re-run the checks in this worktree
npm ci
npm run check
npm run test:rollback
```

Only after review, and with approval:

- commit in that worktree;
- push the branch;
- open a PR into the stack;
- let CI and CodeQL run.

Do not run migrations on staging until RENTMATE_MIGRATION_RECONCILIATION.md §3 steps 1–4 are done.

## 6. Risks and open decisions

1. Google content retention (name and address) is an open decision; see §2.
2. ~~A staging-only migration (`no_show_respects_meetup_evidence`) is not in git.~~ Resolved in the review tree by
   the forward migration `20261201120000_no_show_respects_meetup_evidence_forward.sql`; see
   RENTMATE_MIGRATION_RECONCILIATION.md §5.
3. Staging history is keyed by apply time, so CLI tooling would see everything as unapplied.
4. Android push client registration is not on GitHub.
5. The dev dependency `cross-spawn` has a critical advisory.
6. Business rules (companion Premium by gender, gifts, withdrawals) are specified but not built. See the
   remaining-work document. Nothing was removed.

## 7. Verification addendum (2026-12-01, second session)

Import done exactly as §5, into `~/RentMate-maps-review` (branch `web/maps-booking-location`, both patches applied to
the index, nothing committed). `~/RentMate-Android` and every other worktree were not modified.

- **Deliverables verified.** sha256 of the bundle (`7d2766a6…e5600782`) and `rentmate-web-maps.patch`
  (`a99ec9a4…0297c21a`) match §0. `git bundle verify` ok. Both patches pass `git apply --check`.
- **Merge commits recomputed** with `git merge-tree --write-tree` and diffed against each real commit: `6705502` and
  `99b3798` are pure automatic merges (no manual edits); `f198192` has exactly one conflict, `apps/web/src/App.tsx`,
  resolved as described in §1.3. `setDemoIds` no longer appears anywhere in `apps/web/src`.
- **Android push registration** does not exist in any local tree, stash or commit (`expo-notifications`,
  `getExpoPushTokenAsync`, `register_push_device`, `push/devices` searched in every `apps/mobile`). Nothing is at risk
  of loss; it is unbuilt.
- **Maps controls re-checked in code:** `requireAuth` is mounted (`app.ts:282`) before the `/places` and `/bookings`
  routers (`app.ts:368-369`); limits key on `req.user.id`; the server key travels only in the `X-Goog-Api-Key`
  header, never in a URL; photos return Google's keyless `photoUri` (https only); every Google call has an 8 s
  timeout; the CSP widening in `render.yaml` adds only Google Maps JavaScript domains plus
  `frame-src https://*.google.com`.
- **Google terms re-read live (2026-12-01).** The Service Specific Terms page now shows _last modified November 24,
  2026_ (§2 above cites 2026-10-15). The Places caching rule is now **§15 "Places API (Legacy and New)"**:
  latitude/longitude up to 30 consecutive calendar days, then delete. Place IDs fall under **"Google ID Caching"**:
  "Customer may cache the Google ID values … in accordance with its Documentation", for example `place_id` from the
  Places and Routes APIs. The page has no caching allowance for names or addresses. The conclusion of §2 is
  unchanged: the 30-day purge does not by itself make the integration compliant.
- **Business rules.** No deleted line in the integration touches Premium, gender, withdrawals, OTP, tax, effective
  dating or gifts. Gifts and the gender-based Premium rule exist only as specifications (`docs/`,
  `RENTMATE_WEB_REMAINING_WORK.md` §3), not in code.

### New findings and fixes in this session

1. **The `contact_guard_v2.sql` suite was never run.** It exists in `supabase/tests/`, but no branch registers it in
   `scripts/test-db.mjs` or in the rollback rehearsal. Registered in both: 12/12 ok, and the rollback rehearsal
   passes.
2. **Sign-out could hang on a stalled network.** `disableWebPush()` awaited `DELETE /api/v1/push/devices` with no
   timeout, and `signOut()` waits for it. Added `signal: AbortSignal.timeout(5000)` (`DEVICE_REVOKE_TIMEOUT_MS`) and
   `apps/web/src/notifyDisable.test.ts` (3 tests; the timeout test fails when the signal is removed).
3. **Recovered meetup-evidence migration added as a forward migration**
   (`20261201120000_no_show_respects_meetup_evidence_forward.sql`, with its suite and rollback); see
   RENTMATE_MIGRATION_RECONCILIATION.md §5.

### Automated results in this tree

| Check                         | Result                                                                                                                                                                                                                                                            |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`               | exit 0 with every change in this tree. Policy 686 files ok, API 221/221, web 310/310, 38 DB suites 924/924 (incl. `booking_no_show_evidence` 29/29, `contact_guard_v2` 12/12), production build ok, 10 server secrets absent                                      |
| `npm run test:rollback`       | exit 0. 26 schema-restore checks, incl. the forward migration's rollback (1248 objects compared); the only non-ok line is the expected `api_role_grants.sql` must-fail check                                                                                      |
| `npm run test:db:concurrency` | **Not run.** PostgreSQL 16 installs in this PRoot environment but cannot start: it always needs a small System V shared-memory segment, which PRoot does not provide (`could not create shared memory segment`, also with `shared_memory_type=mmap`). Runs in CI. |
| `npm audit --omit=dev`        | exit 0, 0 vulnerabilities                                                                                                                                                                                                                                         |
| `npm audit`                   | 1 critical (dev-only `cross-spawn` 7.0.6). `rentmate-cross-spawn-lockfile.patch` (→ 7.1.2) passes `git apply --check`; **not applied**                                                                                                                            |
| Manual browser tests          | **Not performed**                                                                                                                                                                                                                                                 |
