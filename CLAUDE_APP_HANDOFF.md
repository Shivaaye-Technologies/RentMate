# RentMate: handoff from Android Termux to the Claude app

Prepared 2026-12-02 on the Android Termux device. Every status in this document was verified there from files, git
history and test runs. Where something was not verified, it says so. **All branches that once existed only on the
device were published to GitHub on 2026-12-02 without force (§9). Nothing has been merged or deployed.** The
post-publish state in §6, §7, §9, §10 and §13 was re-verified from a fresh clone against GitHub on 2026-12-02.

Read this file before changing anything. Then read `CLAUDE.md` and, on this branch, `RENTMATE_INTEGRATION_REVIEW.md`,
`RENTMATE_MIGRATION_RECONCILIATION.md` and `RENTMATE_WEB_REMAINING_WORK.md`.

---

## 1. Product

RentMate is a dating, companionship, social-discovery, booking and paid-companionship marketplace for adults (18+).
It is built from the earlier `soulmate-ai` dating app, keeping its architecture, UI and Happn-inspired design.

Two clients share one backend and must follow the same business rules:

- **Web**: `apps/web` (React 18 + Vite + TypeScript).
- **Android**: `apps/mobile` (Expo React Native). There is only one mobile app; do not create a second.

### Required modules

| Area                  | Requirements                                                                                                                                                                                                                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication        | Phone OTP, email OTP, Google sign-in, secure sessions, logout and session revocation, device management, server-side enforcement                                                                                                                                                                           |
| Onboarding            | Profile, age 18+, gender and preferences, photos, selfie verification with liveness, location permission, interests, consents and safety notices                                                                                                                                                           |
| Discovery             | Discover, nearby, search and filters, likes and matches, vibes, profile view, block, report, privacy and location-visibility controls                                                                                                                                                                      |
| Messaging             | Real-time chat, safe image sharing, read status, block/report, moderation, push notifications                                                                                                                                                                                                              |
| Companion marketplace | Listings, profiles, services, availability calendar, pricing, booking requests, accept/reject, confirmation, cancellation and refunds, histories, no-show handling, meetup confirmation, disputes with evidence, admin moderation                                                                          |
| Maps                  | Google Maps and Places, booking location, directions handoff, member-proposed meeting places, location privacy, coordinate retention and purge                                                                                                                                                             |
| Live and calls        | Live rooms, join/leave, host controls, reporting, call history, authorization; token-gated features only when approved                                                                                                                                                                                     |
| Wallet and tokens     | Balance, purchase, spending, earnings, gifts, refunds and settlement history; customer and companion balances kept separate; balances computed on the server                                                                                                                                               |
| Gifts                 | Catalogue purchase delivered to the recipient and credited to their earnings once                                                                                                                                                                                                                          |
| Notifications         | In-app and push for bookings, matches, chat, gifts, payments, verification and settlement; user preferences                                                                                                                                                                                                |
| Safety                | Report, block, safety centre, emergency information, meetup safety, suspicious-activity detection, suspension and appeals                                                                                                                                                                                  |
| Admin                 | Users, companions, verification review, bookings, disputes, moderation, token packages and prices, tax configuration, gifts, subscriptions, payments, refunds, earnings, settlement approval, withdrawals, push management, feature flags, audit logs, system health; role-based, least privilege, audited |

### Verification and eligibility

- **All users**: phone OTP, email OTP, selfie with liveness.
- **Companions additionally**: government ID, age verification and eligibility checks. Until these pass, a companion
  cannot publish a listing, enable availability, accept bookings, receive eligible earnings or withdraw.
- Enforced on the server, never only by hiding UI. Never pretend verification passed when no provider is configured.
  Minimize, encrypt and restrict identity and biometric data, and do not keep raw selfies or documents unnecessarily.

---

## 2. Business rules (do not change without the owner's approval)

- Users must be 18+. No adult, pornographic or sexually explicit content (enforced in the database).
- **Premium**: female companions get the first month free, then need Premium. Male companions need Premium from the
  start. Customers using only dating features are never charged for companion eligibility. The gender-based rule
  **requires legal review**: keep it configurable and **off** in production until approved.
- **Meetup OTP**: the server issues a time-limited OTP. The customer tells it to the companion, who enters it in their
  own app. Rate-limited, single-use, never logged. A customer can never mark a meetup complete alone.
- **Booking engine**: validate customer, companion, verification, Premium eligibility and availability; prevent
  overlaps, double payment and double settlement; record every status change; the client can never set prices or
  status.
- **Token economy**: admin-configured packages, prices, bonuses, currency and tax, with effective dates, approval
  workflow and audit logs. Every transaction keeps an immutable snapshot of its price, quantity, bonus, currency and
  tax. Future price changes never alter past transactions. **Never hard-code GST or any tax rate.**
- **Ledger**: server-side, append-only, balanced, idempotency keys, atomic updates, reversals instead of deletions, no
  negative balances unless a reviewed rule allows it. Never trust a balance or amount sent by a client.
- **Gifts**: a purchase of a catalogue item, credited once to the recipient's **earnings** ledger. Never a
  wallet-to-wallet token transfer. Customer tokens and companion withdrawable earnings are separate balances.
- **Withdrawals**: companions only, eligible earnings only, after KYC, Premium and admin approval. Customers never
  withdraw. No invented exchange rates, commissions, fees or tax rates: all configurable and business-approved.
- **Payments**: sandbox first, server-side signature and webhook verification, idempotency, never mark success from
  a client response, never store card data.
- **Notifications**: content stays generic. Never include message text, OTPs, addresses, coordinates, identity or
  payment data.

## 3. Security rules

- Never read, print or commit `.env` files or secrets. Only `.env.example` files are tracked (verified).
- No service-role keys in web or mobile code. Auth fails closed (503) when unconfigured.
- Never disable or weaken auth, RLS, rate limits or helmet to make something work, and never weaken a test.
- Migrations are append-only: never edit or rename one that a database has applied. Fix forward with a new migration.
- Respect the project hooks in `.claude/hooks/`; if one blocks an action, explain and ask instead of working around it.

---

## 4. Architecture (verified on this branch)

- `apps/api`: Node 20+, Express, TypeScript. Entry `src/server.ts`; app factory `src/app.ts` with injected
  dependencies. Modules: `billing/` (Google Play), `jobs/` (booking expiry and settlement), `live/` (LiveKit, signed
  webhooks), `places/` (Google Places and Routes proxy), `push/` (push device registry and payload contract).
- `apps/web`: React + Vite. Modules: `components`, `live`, `maps`, `market`, `rtc`, `security`, `shared`.
- `apps/mobile`: Expo Router (34 route files under `app/`: `(app)`, `(auth)`, `auth`, `call`), its own
  `package-lock.json` and Vitest config. EAS profiles `development`, `preview`, `staging`, `production`.
- `supabase/migrations`: 53 migrations (`20261022210236_init` to
  `20261201120000_no_show_respects_meetup_evidence_forward`). 41 SQL suites in `supabase/tests`. Rollbacks in
  `docs/rollback/`.
- **Hosting**: API and web on Render (`render.yaml`: `soulmate-api`, `soulmate-web`, both **auto-deploy `main`**).
  Database and auth on Supabase. Android builds via EAS.
- **CI** (`.github/workflows/ci.yml`): policy, Prettier, lint, typecheck, tests, rollback rehearsal, wallet upgrade,
  hooks, aihub, build, bundle-secret scan, production `npm audit`. Android APK workflows also exist.

### Environment variable names (values never in git)

- API: `NODE_ENV`, `PORT`, `CORS_ORIGINS`, `TRUST_PROXY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SECRET_KEYS`,
  `BOOKING_JOBS_DB_SECRET`, `BILLING_DB_SECRET`, `PLACES_DB_SECRET`, `LIVE_WEBHOOK_DB_SECRET`, `LIVEKIT_URL`,
  `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVE_COUNTRY_HEADER`, `GOOGLE_MAPS_SERVER_KEY`, `GOOGLE_PLAY_PACKAGE_NAME`,
  `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`, `GOOGLE_PLAY_RTDN_TOKEN`, `PLAY_BILLING_IMPLEMENTATION`. (The unpublished
  free-discovery work adds `DISCOVERY_DB_SECRET`; see §8.)
- Web: `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_MAPS_BROWSER_KEY`,
  `VITE_GOOGLE_MAPS_MAP_ID`.
- Mobile: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_API_URL`.

### Supabase projects

- **Staging**: `RentMate-staging` (`wgoscvlghavqepaojeao`). Its migration history is keyed by **apply time**, not file
  version (47 rows, last 2026-11-28). **Never run `supabase db push` against it**: it would try to re-run everything.
  Apply by name, one at a time, only with approval. `20261128120000_contact_guard_v2` is applied under that old name;
  never apply the renamed file `20261129180000_contact_guard_v2` there.
- **Production** (`soulmate-ai`, `hguaridlbtszqeyplhpm`) has none of the RentMate migrations. Out of scope without
  written approval and a fresh backup.

---

## 5. Verified feature status

A screen alone does not count as done. Evidence is from `web/maps-booking-location` plus the push branches.

| Area                                                    | Status                                                                                                                                                                       |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email + password sign-in                                | Implemented (web `apps/web/src/components/AuthScreen.tsx:105`, `:118`; mobile `apps/mobile/src/lib/auth.ts:47`)                                                              |
| Google sign-in                                          | Mobile only (`apps/mobile/src/lib/auth.ts:136-141`)                                                                                                                          |
| Phone OTP, email OTP                                    | **Not implemented**                                                                                                                                                          |
| Selfie / liveness, government ID / KYC                  | **Not implemented**                                                                                                                                                          |
| Age 18+ attestation                                     | Implemented (migrations `20261123130000`, `20261123140000`)                                                                                                                  |
| Marketplace, bookings, token holds, settlement          | Implemented with sandbox tokens (migrations `20261119090000`, `20261126090000`–`20261126170000`)                                                                             |
| Meetup OTP and no-show rules                            | Implemented (`20261128100000_booking_otp_release`, `20261201120000_…_forward`)                                                                                               |
| Live rooms and calls                                    | Implemented with LiveKit and signed webhooks                                                                                                                                 |
| Token wallet and ledger                                 | Implemented. **All money paths are locked off** by constraints in `20261120100000_token_wallet.sql:35-45` (purchases, deposits, transfers, withdrawals, redemption, payouts) |
| Admin pricing and tax configuration                     | Implemented with propose/approve and effective dates (`20261123160000_financial_config_versions.sql`; `apps/web/src/market/FinancialConfigAdmin.tsx`)                        |
| Subscriptions / entitlements                            | Partial (`20261124160000_token_subscription_entitlements`)                                                                                                                   |
| Female / male Premium rule                              | **Not implemented** (legal review required)                                                                                                                                  |
| Gifts                                                   | **Not implemented**                                                                                                                                                          |
| Withdrawals and companion payouts                       | **Not implemented**, locked off                                                                                                                                              |
| Payment provider (Razorpay etc.)                        | **Not implemented**: only an admin provider-account registry (`apps/web/src/market/PaymentAccounts.tsx`); no payment API or payment webhooks                                 |
| Google Play Billing                                     | Server verification present (`apps/api/src/billing/googlePlay.ts`)                                                                                                           |
| Maps and booking location                               | Implemented (web, API, DB). **Open legal decision**: Google place names and addresses are stored indefinitely                                                                |
| Free discovery cap (6 people per view for free members) | **Unpublished WIP**, in the backup snapshot only (§8)                                                                                                                        |
| Push notifications                                      | Foundation only (§6)                                                                                                                                                         |

## 6. Push notification work (verified 2026-12-02)

Branches `feat/expo-push-sender` (`95807fe`: Prettier on top of `c895db1`) and `feat/android-push-registration`
(`7345ffa`: Prettier on top of `df8ab06`) are stacked on this branch as open PRs #33 and #34. CI passes on both tips.

| Item                                                                                                                                                                          | Status                                                                    | Evidence                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expo sender: disabled by default, fixed endpoints, token validation, batch limits, 2xx body validation, request-level errors, duplicate ticket IDs, error and token redaction | **Done, committed** (`bf44510`, `b9938da`, `db349c3`)                     | `apps/api/src/push/expoSender.ts`; push tests 84/84; regression tests fail on pre-fix code                                                                                                                  |
| Copy, kind and category drift test                                                                                                                                            | **Done, committed** (`d4ccebd`)                                           | `apps/api/test/pushCopyParity.test.ts` (5 checks)                                                                                                                                                           |
| Registration-generation migration and transactional outbox                                                                                                                    | **Done, committed** (`6ae3495`, `5ce3a6a`), never applied to any database | `supabase/migrations/20261201130000_push_device_generation.sql`, `20261201140000_push_transactional_outbox.sql`                                                                                             |
| Rollbacks with role guard and missing-role rehearsal                                                                                                                          | **Done, committed** (`c895db1`)                                           | `npm run test:rollback` 26/26 (in-memory). The generation rollback is a **documented security downgrade**                                                                                                   |
| Android consent, permission denial, serialized operations, account switching                                                                                                  | **Done** (`1ac62d6`)                                                      | covered by tests                                                                                                                                                                                            |
| Android sign-out cleanup before `signOut()` (bounded to 5 s) and old-token removal after refresh, with stored retry                                                           | **Done, committed** (`df8ab06`)                                           | `apps/mobile/src/lib/pushRegistration.ts` `unregisterBeforeSignOut`; push tests 23/23, mobile suite 143/143, mobile typecheck clean. ESLint not run on the device (no root `node_modules` in that worktree) |
| Push worker (claim/lease, ack, retry, dead-letter, lease recovery, receipts, DeviceNotRegistered wiring, preference checks), event producers                                  | **Not implemented**                                                       | Nothing calls `enqueue_push_event`                                                                                                                                                                          |
| Push delivery enabled?                                                                                                                                                        | **No**                                                                    | No sender caller, enable flag, Expo env var, web-push library or producer                                                                                                                                   |

Open push findings: `apps/web/public/sw.js:10` reads `payload.url` while the API sends `path`; `sw.js:6` and `:9`
use two different fallback texts; the outbox needs a `recipient_id` index (a cascade test at 100,000 rows: full
table scan ~108–180 ms, indexed ~12–13 ms); Android needs Firebase/EAS push credentials (no `googleServicesFile`).

---

## 7. Inventory of the Termux device (2026-12-02)

### Worktrees

| Path                                 | Repository        | Branch                               | HEAD                   | Uncommitted                                                                                                           |
| ------------------------------------ | ----------------- | ------------------------------------ | ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `~/RentMate-Android`                 | RentMate-Android  | `fix/irl-public-place-proposal`      | `dd6a198`              | 54 entries, kept in place; 51 of them are also in the backup snapshot branch (§8)                                     |
| `~/RentMate-maps-review`             | RentMate-Android  | `web/maps-booking-location`          | `a1fd0fa`              | none                                                                                                                  |
| `~/RentMate-claude-work`             | fresh clone       | `web/maps-booking-location`          | `a1fd0fa`              | none                                                                                                                  |
| `~/RentMate-token-fix`               | RentMate-Android  | `fix/token-booking-fail-closed-work` | `f076591`              | none                                                                                                                  |
| `~/RentMate-web-format`              | RentMate-Android  | `fix/web-token-booking-format`       | `2ecbd7e`              | none                                                                                                                  |
| `~/rentmate-pr20-contact-guard-sync` | RentMate-Android  | `fix/pr20-contact-guard-sync`        | `aee8224`              | none                                                                                                                  |
| `~/rentmate-pr20-prettier`           | RentMate-Android  | `chore/pr20-prettier`                | `7c038ce`              | none                                                                                                                  |
| `~/RentMate-push-fix`                | RentMate-push-fix | `feat/push-notification-foundation`  | `f8cb485`              | none                                                                                                                  |
| `~/RentMate-push-delivery`           | RentMate-push-fix | `feat/expo-push-sender`              | `c895db1`              | none                                                                                                                  |
| `~/RentMate-android-push`            | RentMate-push-fix | `feat/android-push-registration`     | `df8ab06`              | none                                                                                                                  |
| `~/RentMate-work`                    | RentMate-work     | `feature/rentmate-conversion`        | `1cea99b`              | `package-lock.json`: 26 removed `"peer": true` lines from an npm version rewrite, no dependency change. Not committed |
| `~/RentMate-staging-build-af7825a`   | separate clone    | `staging/rentmate-android`           | `af7825a`              | none                                                                                                                  |

Unversioned copies: `~/RentMate-verify-fixes` (git repo without commits) and `~/RentMate-verify-round5` (not git).
Only unique file found earlier: `20261129100000_booking_profile_access_window.sql` in `~/RentMate-verify-fixes`. It is
now preserved on GitHub in `backup/verify-fixes-booking-profile-access-window` (`a7c356f`, on top of `03cb22c`).

### Branches published from this device on 2026-12-02

| Branch                                               | Commits (oldest first)                                                                                                                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web/maps-booking-location`                          | `6705502 99b3798 f198192 0a91c73 8435d20 5a41c6e 4c6c075 10a1a77 9b89595 a1fd0fa` (`a1fd0fa` added this document)                                                                                           |
| `feat/expo-push-sender`                              | `bf44510 b9938da 6ae3495 5ce3a6a db349c3 d4ccebd c895db1 95807fe` (`95807fe`: Prettier fix; CI failed on `c895db1`, passes on `95807fe`)                                                                    |
| `feat/android-push-registration`                     | `1ac62d6 df8ab06 7345ffa` (`7345ffa`: Prettier fix)                                                                                                                                                         |
| `fix/irl-public-place-proposal` (local)              | `37d86ee dd6a198`, published as `backup/irl-public-place-proposal-local-dd6a198`. Diverged from GitHub's branch of that name: do not merge; it still has the old `20261128120000_contact_guard_v2` name     |
| `backup/rentmate-android-wip-20261202`               | `03cb22c` on top of `dd6a198` (snapshot of the uncommitted work, §8)                                                                                                                                        |
| `backup/verify-fixes-booking-profile-access-window`  | `a7c356f` on top of `03cb22c` (the unique migration from `~/RentMate-verify-fixes`; backup, not for merge)                                                                                                  |
| `backup/stash-0`                                     | `a4403a0 b0ec960` (= `stash@{0}`, "local engineering docs backup")                                                                                                                                          |
| `backup/stash-1`                                     | `3f55ed8 f9d7834` (= `stash@{1}`, "local payment admin and docs backup")                                                                                                                                    |
| `backup/stash-2`                                     | `66b6b33 9d594c3` (= `stash@{2}`, "local MarketAdmin backup")                                                                                                                                               |
| `backup/stash-3`                                     | `4d2e2fc 13a10b8` (= `stash@{3}`, "local engineering docs backup")                                                                                                                                          |

The four stashes still exist in `~/RentMate-Android`; the `backup/stash-*` branches point at the same commits.

### GitHub (`Shivaaye-Technologies/RentMate`)

- Default branch: `feature/rentmate-conversion` (`1cea99b`). `main`: `b34bf5b` (**auto-deploys to Render**).
- 44 branches: 34 that existed before, plus the 10 published on 2026-12-02 (the table above, except the local
  `fix/irl-public-place-proposal` row, which was published under its `backup/` name).
- Branches to preserve on GitHub: all existing ones. Nothing should be deleted or force-pushed.
- **No branch protection** exists on `main`, the default branch or `web/maps-booking-location`. The approval rules in
  §12 are the only safeguard, and `main` auto-deploys to Render.

### Backups in `~/storage/downloads/`

`rentmate-android-untracked-20261201.tgz`, `rentmate-android-uncommitted-20261201.diff`,
`rentmate-android-push-registration-1ac62d6.bundle`, `rentmate-push-delivery-untracked-20261201.tgz`,
`rentmate-push-delivery-uncommitted-20261201.diff`, `rentmate-push-delivery-originals-pre-review-20261201/`, and an
earlier draft of this document (superseded by this file).

---

## 8. Unpublished `~/RentMate-Android` work and its migration conflicts

The 54 uncommitted entries on `fix/irl-public-place-proposal` are preserved in place and, except three, in
`backup/rentmate-android-wip-20261202` (`03cb22c`), a snapshot commit made without touching the working tree (51
entries, verified byte-for-byte). It is a **backup, not for merge**. Excluded: `tatus` and an empty file named
`tyle(web): apply exact Prettier formatting"` (accidental output of mistyped git commands), and
`rentmate-redesign.bundle` (its only commit, `8ecd7b7`, is already on GitHub).

Contents: free discovery cap (API `preview.ts`, `DISCOVERY_DB_SECRET` placeholder in `.env.example` and
`render.yaml` with `sync: false`, migration, tests), profiles read scope, mobile contact check, back navigation and
preview helpers, test-script registrations, and a review-only staging SQL listing. On that state, the API typecheck
passed and API tests passed 190/190. Mobile tests could not run on the device (see §10).

### Policy failures (`npm run test:policy`)

| Migration                                                         | Cause                                                | Applied to staging?  | Safe forward-only resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------- | ---------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261128120000_contact_guard_v2` (committed on the local branch) | Added after `20261129170000_scoped_profile_creation` | Yes, under this name | Already resolved on GitHub: the same content is `20261129180000_contact_guard_v2`. Never merge the local branch; staging keeps its alias (see the reconciliation document)                                                                                                                                                                                                                                                                                                                                           |
| `20261128110000_no_show_respects_meetup_evidence`                 | Same ordering rule                                   | Yes                  | Already resolved: `20261201120000_no_show_respects_meetup_evidence_forward` on this branch. Never add the old file                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261128130000_free_discovery_cap`                               | Same ordering rule                                   | No                   | Re-create as a **new** migration dated after the newest one on the integration branch. **Do not reuse it unchanged**: it redefines `private.integration_secrets_name_check` as `('livekit_webhook', 'play_billing', 'booking_jobs', 'discovery')`, and `20261201100000_booking_meeting_place` redefines it as `(…, 'places')`. Each list lacks the other's name, so whichever runs last breaks the other (or fails if the other's secret row exists). The new migration must allow both `'places'` and `'discovery'` |
| `20261128140000_profiles_read_scope`                              | Same ordering rule                                   | No                   | Re-create as a new, later migration. No later migration on this branch touches `public.profiles` policies or its helpers; re-check the policy name it replaces against the schema at that time                                                                                                                                                                                                                                                                                                                       |

None of these files has been renamed or edited.

---

## 9. GitHub publishing (completed 2026-12-02)

These commands were run on 2026-12-02 and are kept as a record; do not run them again. Every push used an explicit
destination (several local branches track a different remote branch) and never `--force`. All destination names were
new on GitHub at the time.

```bash
# 1. Re-check that none of the names exist on GitHub yet (read-only)
git -C ~/RentMate-Android ls-remote --heads origin web/maps-booking-location feat/expo-push-sender \
  feat/android-push-registration 'backup/*'

# 2. From the RentMate-Android repository
cd ~/RentMate-Android
git push origin \
  web/maps-booking-location:refs/heads/web/maps-booking-location \
  fix/irl-public-place-proposal:refs/heads/backup/irl-public-place-proposal-local-dd6a198 \
  backup/rentmate-android-wip-20261202:refs/heads/backup/rentmate-android-wip-20261202 \
  backup/stash-0:refs/heads/backup/stash-0 \
  backup/stash-1:refs/heads/backup/stash-1 \
  backup/stash-2:refs/heads/backup/stash-2 \
  backup/stash-3:refs/heads/backup/stash-3

# 3. From the RentMate-push-fix repository
cd ~/RentMate-push-fix
git push origin \
  feat/expo-push-sender:refs/heads/feat/expo-push-sender \
  feat/android-push-registration:refs/heads/feat/android-push-registration

# 4. Verify (read-only): each remote tip must equal the local tip
git -C ~/RentMate-Android ls-remote --heads origin
```

GitHub tips verified after publishing: `web/maps-booking-location` `a1fd0fa`; `feat/expo-push-sender` `95807fe`
(contains `c895db1`); `feat/android-push-registration` `7345ffa` (contains `df8ab06`);
`backup/irl-public-place-proposal-local-dd6a198` `dd6a198`; `backup/rentmate-android-wip-20261202` `03cb22c`;
`backup/verify-fixes-booking-profile-access-window` `a7c356f`; `backup/stash-0` `b0ec960`; `backup/stash-1`
`f9d7834`; `backup/stash-2` `9d594c3`; `backup/stash-3` `13a10b8`. Later reviewed commits may move the first three
tips forward; they must still contain these commits.

Intentionally not published: the 54 entries as working changes (preserved locally and in the snapshot branch),
`~/RentMate-work/package-lock.json` (generated rewrite).

### Integration order (each step a reviewed PR, merged only with owner approval)

PR #32 (`web/maps-booking-location` into `feat/topbar-token-balance`) sits on an open chain: #20
(`fix/irl-public-place-proposal` into `feature/rentmate-round5`) → #21 → #22 → #23 → #32. Those must be reviewed and
merged in that order first.

1. PR #32: `web/maps-booking-location` into its stack base, with CI green (CI passes on `a1fd0fa`; confirm it includes
   `test:db:concurrency`, which needs real PostgreSQL and could not run on the device).
2. PR #33: `feat/expo-push-sender` on top. Keep `20261130110000_push_device_registry` (the maps branch's rename): the push
   branch still has `20261130100000_push_device_registry`, which collides with `20261130100000_disable_demo_mode`.
   Expected overlap: `apps/api/src/push/payload.ts`. Re-run `npm run test:policy` and `npm run test:rollback`.
3. PR #34: `feat/android-push-registration` (overlaps the maps branch only in `apps/mobile/app.config.ts`, on different lines;
   changes `apps/mobile/package-lock.json` and bumps Expo to `~58.1.0`). Run ESLint in CI: it could not run on the
   device for this branch.

---

## 10. Outstanding work, by priority

1. ~~Authenticate to GitHub and publish the branches in §9~~ (done 2026-12-02). Next: review and merge the PR stack in
   order (#20 → #21 → #22 → #23 → #32, then #33 and #34), each with owner approval. Confirm `test:db:concurrency` runs
   in CI.
2. Staging migration reconciliation (see `RENTMATE_MIGRATION_RECONCILIATION.md`): apply by name only, with approval.
3. Google place-name and address retention: adopt the place-ID-only design or get written approval.
4. Push worker, event producers, outbox `recipient_id` index, Firebase/EAS credentials, `sw.js` `url`/`path` fix.
5. Free discovery cap and profiles read scope: re-create as new forward migrations as described in §8, then review
   the rest of the snapshot branch.
6. Phone OTP, email OTP, selfie/liveness, companion ID and age checks (select providers first).
7. Payment provider integration (sandbox), gifts as catalogue purchases, withdrawals and payouts, gender-based
   Premium rule: all need business, legal and tax approval.
8. Dev-only `cross-spawn` advisory (GHSA-ghv9-86vm-4v8m): 7.1.2 was published 2026-11-29 without provenance; review
   upstream before applying the prepared lockfile patch.

Device note: `~/RentMate-Android/apps/mobile/node_modules` was installed from native Termux and has only
`@rolldown/binding-android-arm64`, so its tests cannot run under the PRoot Ubuntu environment (which needs
`binding-linux-arm64-gnu`). This does not affect a fresh clone.

## 11. Testing commands

```bash
npm ci
npm run check                 # policy, Prettier, ESLint, typecheck, unit tests, DB suites, build, bundle-secret scan
npm run test:db               # in-memory PGlite only
npm run test:rollback         # in-memory PGlite only; takes over 10 minutes
npm run test:db:concurrency   # needs a disposable PostgreSQL (CI)
cd apps/mobile && npm ci && npx vitest run && npx tsc --noEmit
```

Never point a test or script at staging or production. Report results exactly; never claim a check passed without
running it.

## 12. Deployment and approval boundaries

Explicit owner approval is required for each of these:

- GitHub authentication, pushing, opening or merging PRs, and any change to `main` or the default branch.
- Deployments, including any merge to `main` (Render auto-deploys it).
- Any migration or rollback on staging or production.
- Enabling payments, payouts, withdrawals, gifts, push delivery, paid live features or the gender-based Premium rule.
- Tax rates and financial business rules; KYC or biometric providers with real personal data.
- Secrets, credentials, DNS, billing; installing or upgrading dependencies.

## 13. How Claude should resume

1. Confirm the branches in §9 exist on GitHub at the listed tips, or at newer tips that still contain them (check with
   `git merge-base --is-ancestor <listed-tip> origin/<branch>`). If any is missing or no longer contains its listed
   tip, stop and ask the owner.
2. Never reset, clean, force-push, rebase or amend published branches. Work on new feature branches.
3. Run the commands in §11 before changing anything, and report the results exactly.
4. Continue with §10 in order, stopping at every approval gate in §12.
