# Fourth independent review of `f13a885`

Date: 2026-12-04 (IST). Read-only review in a fresh standalone clone (`/home/claude/review4-f13a885`), built from
`2b59341` and `out/rentmate-third-review-fixes-f13a885.bundle`. Nothing was fixed during the review.

## Identity

| Item        | Value                                                                                                                                                                                                                                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bundle      | sha256 `cfd86bf0c3ce8f600192f70eefc2f5a77377ffacb6c8658f3a58981f88fa1dff` (matches), verifies, `git fsck` clean                                                                                                                                                                                                             |
| Base / head | `2b59341bb26de6659998b29f7fa21da1d9282121` -> `f13a885944167e2ec105a8fdb67260cd8225884a`, 3 commits (`6339f7c`, `63a09e6`, `f13a885`), one parent each                                                                                                                                                                      |
| Signatures  | Correction to earlier reviews: the commits are **SSH-signed** (ed25519, key `SHA256:32dP45eSMmVSt/G/CGvcxl/P+MO3Nwj9xeTh/GSA2wc`, the session key), and the signatures verify cryptographically. Git shows `N`/`B` only because no allowed-signers file exists here. Whether GitHub would show them as verified is unknown. |

## Findings

### Medium

- **M1. Repeated whitespace defeats every phrase rule (pre-existing, also in v6).** Neither the app check
  (`apps/web/src/contactGuard.ts:153`, `normalise`) nor the database (v7 migration lines 54-79) collapses whitespace.
  Sent through the real booking-chat triggers: "follow me on my page", "message me on tele", "pay me outside",
  "direct payment please", "pay me\ndirectly". App check also allows "wa pe aao", "lets talk outside the app", tab,
  hyphen, accented and full-width variants. Phone and handle detection still work.
- **M2. Negative wording before the phrase still gets the in-app exemption.** v7 only constrains what follows the
  in-app wording (`contactGuard.ts:105-130`, migration lines 17-45). 16 allowed by app and database, 3 sent through
  the triggers: "I hate direct payment through the app", "Cash beats direct payment through the app", "Who needs
  direct payment through the app"; also "Forget ...", "Screw ...", "Tired of ...", "Nobody uses ...", "xD", "kek", "/s",
  🙃, 😆.

### Low

- **L1. Sentence punctuation defeats the split check.** "direct payment through the app." then "is way too expensive"
  was sent through the trigger; also with ? and ! (`contactGuard.ts:139`, migration line 170; documented in
  `docs/CONTACT_FILTER_POLICY.md:45`).
- **L2. New false refusals.** 15 of 19 everyday phrasings refused (all but the two Hinglish ones allowed by v6). Through
  the triggers: "Can I pay you directly via the RentMate app?", "I don't mind direct payment through the app", "Is
  direct booking possible in the app on Sunday?"; also "..., right?", 👍, "lol yes, pay me directly in the app". An
  unpunctuated message makes the member's following messages refused (seen in a trigger run).
- **L3. Rollback order contradicts itself** (`docs/DEPLOYMENT_MIGRATION_ORDER.md:157`): it lists "... 10, 9, 7, then 6
  and 5" past migration 8, which has no script, while saying to stop at it.
- **L4. Row 5 understates data loss** (line 123): the meeting-place rollback also drops 8 more columns (10 in all; see
  the correction below) of
  `public.bookings`; its refusals happen when constraints are re-added after the drops, so it is safe only inside one
  transaction.
- **L5. The history-row delete does not check that it deleted anything** (line 173).
- **L6. New `cross-spawn` advisory** GHSA-m6qr-m48x-3xhh in addition to GHSA-ghv9-86vm-4v8m (development only;
  `npm audit --omit=dev` 0).

### Carried over

GitHub rules (re-checked: `main` none; default branch deletion and non-fast-forward only), EAS query (`project`,
`applicationArchiveUrl`; not verified live), staging ledger older than 24 hours, chat transient gaps (2,517 of 3,000
cases, 0 settled), `EXPO_TOKEN` handling, `minimatch` (4), Android minimum-version wording, stale `supabase db push`
guidance in `docs/RENTMATE_STAGING_PLAN.md`.

## Verified correct

The previous corpus (20 + 40 + 19, 14 split scenarios); app/PGlite/PostgreSQL 16 parity (934 + 68 inputs, and 1,002
on PostgreSQL 16 C.UTF-8, 0 differences); concurrency 17/17; v7 migration functions only, boundary unforgeable, lock
and `security definer` kept, helpers not executable by API roles; v7 rollback exact (1,562 objects); rollback
inventory matches every file; APK trust lists empty and the website "coming soon"; no secrets in the diff.

## Tests run (all passed)

Policy (823 files), format, lint, typecheck; API 239, web 464, APK 43, database 52 (v7 12/12); mobile 151, tsc,
eslint, native, bundle secrets; build; bundle secrets 17; hooks 21/21; rollback rehearsal 40 steps; concurrency 17/17.
Blocked: live EAS, GitHub private settings, staging and PostgreSQL 17.

Recommendation: **not safe for staging rehearsal**; public release blocked pending external verification.

Probe corpus: `docs/reviews/evidence/fourth-review-contact-probes.json`.

## Correction after review (fix branch `fix/fourth-review-f13a885`)

L4 said "8 columns". Parsing `docs/rollback/20261201_booking_meeting_place.rollback.sql` shows **ten** `drop column`
statements on `public.bookings`: nine added by migration 5 and `meeting_coords_cached_at` added by migration 6. Row 5
now lists all ten, and `apps/web/src/deploymentOrder.test.ts` compares the row with the script so the count cannot
drift again.
