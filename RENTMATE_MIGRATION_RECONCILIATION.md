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

All other 45 staging migrations match a repository file exactly (name and md5 checked for the newest seven).

Not yet applied on staging:

- `20261129170000_scoped_profile_creation`;
- `20261129180000_contact_guard_v2` (applied under its old name);
- `20261130100000_disable_demo_mode`;
- `20261130110000_push_device_registry`;
- `20261130120000_push_device_account_switch`;
- `20261201100000_booking_meeting_place`;
- `20261201110000_meeting_place_coordinate_retention`.

## 3. Reconciliation plan (staging only, after a backup)

1. **Freeze.** No migrations on staging until steps 2–4 are merged.
2. **Recover 2a into git.** Commit the recovered `20261128110000_no_show_respects_meetup_evidence.sql` under its
   applied name. Do not change a byte; the md5 must stay `69bfdaa4…`. Then update `scripts/test-db.mjs`, the rollback
   STEPS, and the `booking_otp_release.sql` expectations.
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
   6. `20261201110000_meeting_place_coordinate_retention`.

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
  - `md5(array_to_string(statements, E'\n'))` per row compared with `printf '%s' "$(cat file)" | md5sum`.
