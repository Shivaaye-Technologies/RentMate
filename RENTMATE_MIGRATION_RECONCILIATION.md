# RentMate migration-history reconciliation

Checked 2026-12-01. Sources:

- every branch on `origin` (`Shivaaye-Technologies/RentMate`);
- the integration bundle (`web/maps-booking-location` @ `f198192`);
- the staging Supabase project **RentMate-staging** (`wgoscvlghavqepaojeao`). Read-only queries only.

Production (`hguaridlbtszqeyplhpm`, soulmate-ai) was not contacted.

## 1. The 20261130100000 collision

| File                                            | Branches on GitHub                                                                           | Applied on staging?                                                                                                                          |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261130100000_disable_demo_mode.sql`          | fix/remove-demo-mode, companion-navigation-entry, companion-role-badge, topbar-token-balance | **No**. Not in `supabase_migrations.schema_migrations`, and its effects are absent: all 6 demo functions and both demo triggers still exist. |
| `20261130100000_push_device_registry.sql`       | push-notification-foundation, fix/push-device-account-switch, push-delivery-pipeline         | **No**. No migration row and no `public.push_devices` table.                                                                                 |
| `20261130120000_push_device_account_switch.sql` | fix/push-device-account-switch, push-delivery-pipeline                                       | **No**                                                                                                                                       |

Neither file has been applied anywhere I can see, so renaming one of them now is safe. In the integration bundle the
push file is renamed to **`20261130110000_push_device_registry.sql`**:

- the content is byte-for-byte unchanged (git rename R100);
- it still sorts before `20261130120000_push_device_account_switch.sql`, which depends on it;
- it sorts after `disable_demo_mode`;
- the repository's policy guard accepts it because a staged or committed git rename keeps its original position.

An equally safe alternative is to rename `disable_demo_mode` to `20261130130000_…` instead and leave the push branch
untouched. Choose one, not both.

**Before merging, confirm with every person who ran migrations by hand that neither file was applied to any other
database** (a local Supabase, another staging, a teammate's project). If one was, keep that file's name and rename
the other.

## 2. Problems found that are more serious than the collision

### 2a. A migration on staging that is not in any branch

Staging contains `20261128110000_no_show_respects_meetup_evidence` (applied 2026-11-28 19:14 UTC), but no branch on
GitHub contains it. It changes `booking_jobs_no_show` so that:

- a member's "we met" confirmation is never refunded;
- a companion-only confirmation is frozen for review;
- a refund happens only after both the grace window and the booking have ended.

It also adds `booking_confirm_meetup`.

- It was recovered from `schema_migrations.statements` into
  `recovered-from-staging/20261128110000_no_show_respects_meetup_evidence.sql`. Its md5 matches staging
  (`69bfdaa47beea0db15a8fcca3dd5e2dc`).
- It is **not** in the patch. Adding it changes no-show behaviour, so `booking_otp_release.sql` expectations must be
  updated and the web/Android "We met" action wired up. Find the session or worktree that wrote it (probably a local
  branch that was never pushed) before re-creating it, so the two copies do not diverge.
- Until it is in the repository, the code on every branch refunds a booking at start + 60 minutes even when the member
  confirmed the meetup, while staging does not.

### 2b. An applied migration that was renamed afterwards

Staging applied `20261128120000_contact_guard_v2`. Commit `aee8224` (fix/irl-public-place-proposal) then renamed it to
`20261129180000_contact_guard_v2.sql`. The content is identical (md5 matches staging), but the name differs from
staging's history.

### 2c. Staging history uses apply timestamps, not file versions

Every staging row has `version` = the time it was applied (e.g. `20261128191431`) and `name` = the file name, because
migrations were applied through the Supabase MCP `apply_migration`. `supabase db push` and `supabase migration list`
compare **versions**. To the CLI, all 47 repository files look unapplied, and running `db push` against staging would
try to re-run them all.

### 2d. Status of the other files

All other 45 staging migrations match a repository file exactly. (Originally checked for the newest seven only; all 45
were re-checked byte-for-byte on 2026-12-01, see §5 and the corrected method in §4.)

Not yet applied on staging:

- `20261129170000_scoped_profile_creation`;
- `20261129180000_contact_guard_v2` (applied under its old name);
- `20261130100000_disable_demo_mode`;
- `20261130110000_push_device_registry`;
- `20261130120000_push_device_account_switch`;
- `20261201100000_booking_meeting_place`;
- `20261201110000_meeting_place_coordinate_retention`;
- `20261202100000_contact_guard_v3_false_positives` (added 2026-12-02; replaces only `private.contact_info`).
- `20261203090000_verification_and_companion_eligibility`, `20261203100000_earnings_ledgers_and_gifts`,
  `20261203110000_companion_withdrawals`, `20261203112000_concurrency_hardening`, `20261203120000_web_token_payments`
  (added 2026-12-03 on `feat/platform-completion`; every new switch ships off).

## 3. Reconciliation plan (staging only, after a backup)

1. **Freeze.** No migrations on staging until steps 2–4 are merged.
2. **Recover 2a into git.** ~~Commit the recovered file under its applied name.~~ **Superseded (2026-12-01):** the
   policy guard rejects a file that sorts before already-added migrations, so the recovered body was added as the
   forward migration `20261201120000_no_show_respects_meetup_evidence_forward.sql` (§5). Do **not** also add a
   `20261128110000` file. The suite, rollback STEPS and `test-db.mjs` are updated; `booking_otp_release.sql` passes
   unchanged (23/23).
3. **Pick one history scheme and record it.** Recommended: keep applying with MCP/`apply_migration` (rows keyed by
   name), and add `docs/STAGING_MIGRATION_LEDGER.md`, which maps each file name to its staging version and md5. For
   contact guard v2, record "applied as `20261128120000_contact_guard_v2`, same content as
   `20261129180000_contact_guard_v2.sql`; do not re-apply".
   - If the team prefers the Supabase CLI, run `supabase migration repair --status applied <file-version>` once per
     already-applied file, after checking each md5. Never rename a staging row by hand.
4. **Never rename a file that a database has applied.** Fix ordering problems with a new migration instead.
   `contact_guard_v2` has been applied, so the repository rename stays as it is; the ledger records the alias.
5. **Apply the pending files to staging in this order, one at a time, running the suites after each:**
   1. `20261129170000_scoped_profile_creation` (it does not depend on contact_guard_v2, which is already there);
   2. `20261130100000_disable_demo_mode`;
   3. `20261130110000_push_device_registry`;
   4. `20261130120000_push_device_account_switch`;
   5. `20261201100000_booking_meeting_place`;
   6. `20261201110000_meeting_place_coordinate_retention`;
   7. `20261202100000_contact_guard_v3_false_positives` (needs contact guard v2, which staging already has under
      `20261128120000_contact_guard_v2`). Then run `contact_guard_v2.sql` and `contact_guard_v3.sql`.
   8. `20261203090000_verification_and_companion_eligibility`;
   9. `20261203100000_earnings_ledgers_and_gifts` (copies existing settlements into the new ledgers once; then check
      `admin_ledger_reconciliation()` is all `ok`);
   10. `20261203110000_companion_withdrawals`;
   11. `20261203112000_concurrency_hardening`;
   12. `20261203120000_web_token_payments`. See `docs/RENTMATE_STAGING_ANDROID_ACCEPTANCE.md` for the tests after each.

   **Updated 2026-12-03:** the list above omits `20261201120000_no_show_respects_meetup_evidence_forward` (idempotent
   on staging) and the later files `20261203130000` to `20261203190000`. The complete, current order is in
   `docs/DEPLOYMENT_MIGRATION_ORDER.md`, which supersedes this list for ordering.

   After each one, check `select name from supabase_migrations.schema_migrations order by version desc limit 1` and
   compare the md5 of its statements with the file.

6. **Production** has none of the RentMate migrations and is out of scope. Before any production work, take a fresh
   backup, get written approval, and use the same ledger.

## 4. Evidence

- Branch listing:
  `git for-each-ref refs/remotes/origin` + `git ls-tree` for `supabase/migrations/2026113*`.
- Staging (read-only):
  - `list_migrations` (47 rows);
  - `pg_proc` / `pg_trigger` / `pg_class` checks for demo, push and meeting-place objects;
  - `md5(array_to_string(statements, E'\n'))` per row compared with the file's md5.
  - **Correction (2026-12-01):** compare against **both** `md5sum < file` (raw bytes) and
    `printf '%s' "$(cat file)" | md5sum` (trailing newline stripped). The 28 rows applied on 2026-11-20/21 were
    stored with the file's trailing newline and match only the raw form; the 17 rows applied on 2026-11-28 match only
    the stripped form. Using the stripped form alone wrongly reports those 28 as different.

## 5. Re-verification addendum (2026-12-01, second session; staging read-only, production not contacted)

- **Staging (`wgoscvlghavqepaojeao`, RentMate-staging) history:** 47 rows, all keyed by apply time; the newest is
  `20261128191534 20261128120000_contact_guard_v2`. There is no row after 2026-11-28. Statement md5s re-checked for
  `contact_info_guard` (`fb9bc29a…`), `booking_otp_release` (`f46d8aba…`), `no_show_respects_meetup_evidence`
  (`69bfdaa4…`) and `contact_guard_v2` (`8d77ff16…`). Each matches the repository file (contact guard v2 under its
  new name `20261129180000`).
- **Collision status on staging:** no `push_devices` table, no `register_push_device` function, demo functions and
  both demo triggers present, no meeting-place columns. Neither `20261130100000` file has been applied. The other
  Supabase projects in the account are paused (INACTIVE) and were not checked.
- **The collision is inside the bundle head itself:** `f198192` contains both `20261130100000_disable_demo_mode` and
  `20261130100000_push_device_registry`; only `rentmate-web-maps.patch` renames the latter. No origin branch has the
  new name yet.
- **The recovered migration is byte-identical** (md5 `69bfdaa4…`) in `~/RentMate-Android` (untracked),
  `~/storage/downloads`, and the unversioned copies in `~/RentMate-verify-fixes` and `~/RentMate-verify-round5`. It
  is not added under its own name. Its body is in the review tree as the forward migration
  `20261201120000_no_show_respects_meetup_evidence_forward.sql` (see item 4 below).

### The recovered migration: facts behind the decision

1. **Policy guard.** Adding the file as `20261128110000` fails `npm run test:policy` ("added after
   20261130120000_push_device_account_switch.sql but sorts before it"). The guard has no exception mechanism for this
   rule.
2. **Deployment does not read a ledger.** No script, workflow or `render.yaml` applies migrations or reads
   `STAGING_MIGRATION_LEDGER.md` (which does not exist). The documented procedure (`docs/DEPLOYMENT_GUIDE.md`,
   `docs/RENTMATE_DEPLOYMENT_RUNBOOK.md`) is the Supabase CLI push or the SQL editor. The CLI matches by version, and
   staging's versions are apply times (§2c), so a ledger would be advisory only.
3. **A byte-identical renamed copy cannot run twice.** The file uses `create function public.booking_confirm_meetup`
   (not `or replace`). Simulated on throwaway PGlite with a staging-shaped schema: re-running it fails with
   `function "booking_confirm_meetup" already exists with same argument types`; inside a transaction (as
   `apply_migration` runs) nothing changes. It fails loudly and does not double-apply.
4. **Chosen and created (2026-12-01): a guard-compliant forward migration, no guard change:** a _new_ forward
   migration after `20261201110000` with the same body, changing only `create function` → `create or replace
function`. Simulated: on the staging-shaped DB it applies cleanly, leaves both function definitions and grants
   byte-identical, and is idempotent (applied twice without error). On a fresh DB it yields the same definitions and
   grants as staging, and `booking_no_show_evidence.sql` passes 29/29 on both. Staging would keep its existing
   `20261128110000` row with no file of that name in git, which must be recorded.

   The real file `20261201120000_no_show_respects_meetup_evidence_forward.sql` is the recovered body (md5
   `69bfdaa4…`) plus a provenance header, with exactly one change: `create function` → `create or replace function`
   for `booking_confirm_meetup`. Re-simulated with the real file: no-op on a staging-shaped DB, idempotent, and a
   fresh DB built from the repository ends with staging's definitions and grants; suite 29/29 on both. Its rollback
   (`docs/rollback/20261201_no_show_respects_meetup_evidence_forward.rollback.sql`) also undoes the original
   `20261128110000` application on staging, because both define the same two functions. Also note: the web client
   already calls `booking_confirm_meetup` (`apps/web/src/market/marketData.ts`), which no committed migration created
   before this file.

### Open ambiguities

- §2 counts "6 demo functions" on staging; a broader name search (`%demo%` in `public` and `private`) finds 8. The
  exact list was not reconciled.
- §2b attributes the contact guard rename to commit `aee8224` on `fix/irl-public-place-proposal`. That is true for
  the **origin** branch; the local `~/RentMate-Android` copy of that branch diverged and still has the old name.
- The paused Supabase projects in the account were not checked for RentMate migrations.

### Other untracked or diverged migration work (at risk; not in any branch)

- In `~/RentMate-Android`, branch `fix/irl-public-place-proposal` is **2 commits ahead and 13 behind** its origin
  branch. It still has contact guard v2 under the old name `20261128120000`, and it holds 54 uncommitted changes,
  including untracked `20261128130000_free_discovery_cap.sql` and `20261128140000_profiles_read_scope.sql` with
  suites and rollbacks. Neither is in git or on staging, and both would fail the same ordering guard.
- `20261129100000_booking_profile_access_window.sql` exists only in the unversioned `~/RentMate-verify-fixes`.
- Push migrations `20261201130000_push_device_generation` and `20261201140000_push_transactional_outbox` exist only
  in `~/RentMate-push-delivery` (6 uncommitted changes).
