# Staging migration ledger

> **Status: VERIFIED from the staging database, 2026-12-03 17:48 UTC.** Every fact below was read from the RentMate
> staging project `wgoscvlghavqepaojeao` ("RentMate-staging", ACTIVE_HEALTHY, Postgres 17) with read-only calls through
> the Supabase connector: `list_migrations` and `SELECT` queries on `supabase_migrations.schema_migrations`. Nothing
> was written. Nothing was inferred from local file names or from apply timestamps. Production
> (`hguaridlbtszqeyplhpm`) was not accessed. Raw evidence:
> `docs/reviews/evidence/staging-schema-migrations-2026-12-03.json`. The ledger is a snapshot: re-run the queries
> below before any staging change and update this file if anything differs.

## How rows were matched

Staging's `version` column is **the time each migration was applied** (the connector assigns it), not the file's
version prefix. The file name is in the `name` column. A row counts as a file only when the MD5 of its stored SQL,
with all whitespace removed, equals the MD5 of the file with all whitespace removed:

```sql
select version, name, coalesce(array_length(statements, 1), 0) as n_statements,
       md5(regexp_replace(array_to_string(statements, ''), '\s+', '', 'g')) as md5_nows,
       length(array_to_string(statements, '')) as len
from supabase_migrations.schema_migrations order by version;
```

```bash
python3 -c "import hashlib,re,sys; print(hashlib.md5(re.sub(r'\s+','',open(sys.argv[1]).read()).encode()).hexdigest())" supabase/migrations/<file>.sql
```

## Applied on staging (47 rows)

| Staging `version` (applied at) | Staging `name`                                           | Repository file                                              | MD5 (no whitespace)                | Result                                                                                                    |
| ------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `20261120213931`               | `20261022210236_init`                                    | `20261022210236_init.sql`                                    | `6ac28d689412e2b408b27320aaec75a8` | Verified: content identical                                                                               |
| `20261120213943`               | `20261022210317_revoke_trigger_function_execute`         | `20261022210317_revoke_trigger_function_execute.sql`         | `3a8992b16016634329b74848a3ae6a7d` | Verified: content identical                                                                               |
| `20261120213946`               | `20261022210959_discovery_and_realtime`                  | `20261022210959_discovery_and_realtime.sql`                  | `39ff9c3deeb75f82c6a1b1e99eb4f949` | Verified: content identical                                                                               |
| `20261120214004`               | `20261022211449_photos_location_superlikes_meet`         | `20261022211449_photos_location_superlikes_meet.sql`         | `ece79f119688feff6b5d31239d5093cf` | Verified: content identical                                                                               |
| `20261120214008`               | `20261022211514_ready_to_meet_invoker`                   | `20261022211514_ready_to_meet_invoker.sql`                   | `03b023e6974a3ba6a31355cd1c579c4e` | Verified: content identical                                                                               |
| `20261120214013`               | `20261023095502_safety_private_helpers`                  | `20261023095502_safety_private_helpers.sql`                  | `31f9277874b4b671614ec6950251b2f0` | Verified: content identical                                                                               |
| `20261120214036`               | `20261023101049_safety_policies_reports_limits`          | `20261023101049_safety_policies_reports_limits.sql`          | `d53b07ed973b03a58355258d273d9e86` | Verified: content identical                                                                               |
| `20261120214436`               | `20261023101930_safety_hide_location_private_photos`     | `20261023101930_safety_hide_location_private_photos.sql`     | `9bd0fd1bdd8345812a0ac907e45dff17` | Verified: content identical                                                                               |
| `20261120214439`               | `20261023103442_fix_write_limits_per_table`              | `20261023103442_fix_write_limits_per_table.sql`              | `44d3cd4911cbf65b6902b1857fc98203` | Verified: content identical                                                                               |
| `20261121024502`               | `20261023101225_safety_profile_functions_delete_account` | `20261023101225_safety_profile_functions_delete_account.sql` | `78fc3d7c51f0f4e7b0543cb9452315fd` | Verified: content identical                                                                               |
| `20261121024540`               | `20261023121400_demo_profiles_testers`                   | `20261023121400_demo_profiles_testers.sql`                   | `4ac031cef81400d95b5181c87f76881b` | Verified: content identical                                                                               |
| `20261121024603`               | `20261023165729_demo_mode_public`                        | `20261023165729_demo_mode_public.sql`                        | `1817b8a0aec9aa31a48905589e27974f` | Verified: content identical                                                                               |
| `20261121034827`               | `20261024090000_profile_details`                         | `20261024090000_profile_details.sql`                         | `f3b3f4cc1eba3a012e89e444b5d48984` | Verified: content identical                                                                               |
| `20261121035103`               | `20261101090000_live_foundation`                         | `20261101090000_live_foundation.sql`                         | `099601fb037e6152621c053e9dd891c4` | Verified: content identical                                                                               |
| `20261121035119`               | `20261118090000_no_adult_content`                        | `20261118090000_no_adult_content.sql`                        | `e072ce479792c6afe618232ec607a9ad` | Verified: content identical                                                                               |
| `20261121035138`               | `20261118100000_policy_hardening`                        | `20261118100000_policy_hardening.sql`                        | `2f74a76b31344c02c601529dc00ce408` | Verified: content identical                                                                               |
| `20261121035517`               | `20261119090000_marketplace`                             | `20261119090000_marketplace.sql`                             | `1d71d64598b43ec5dcbad21e6a7998d5` | Verified: content identical                                                                               |
| `20261121035559`               | `20261120090000_audit_hardening`                         | `20261120090000_audit_hardening.sql`                         | `cb8e44a0ac1ab874f74b17135469325c` | Verified: content identical                                                                               |
| `20261121035628`               | `20261120100000_token_wallet`                            | `20261120100000_token_wallet.sql`                            | `36a22c1845db617373a56e45ce83029e` | Verified: content identical                                                                               |
| `20261121035821`               | `20261121090000_calls_and_live_rooms`                    | `20261121090000_calls_and_live_rooms.sql`                    | `d012b42adaa2452b3c850a873d7a9094` | Verified: content identical                                                                               |
| `20261121035916`               | `20261121100000_admin_mfa`                               | `20261121100000_admin_mfa.sql`                               | `388a46908b76dba4fac932c27a25951b` | Verified: content identical                                                                               |
| `20261121035954`               | `20261122090000_recovery_codes_and_retention`            | `20261122090000_recovery_codes_and_retention.sql`            | `4f68a24f094713eba3153e30cafd91c8` | Verified: content identical                                                                               |
| `20261121040013`               | `20261123090000_guest_host_mutes`                        | `20261123090000_guest_host_mutes.sql`                        | `996c6b7fbaafd56aa280ce88d621ab23` | Verified: content identical                                                                               |
| `20261121040024`               | `20261123100000_integration_secret_strength`             | `20261123100000_integration_secret_strength.sql`             | `20a71fb97e3869efb8d9959ddd811f77` | Verified: content identical                                                                               |
| `20261121040034`               | `20261123110000_photo_privacy`                           | `20261123110000_photo_privacy.sql`                           | `67628ff1d62f9e576a4b848cd5d7a32b` | Verified: content identical                                                                               |
| `20261121040051`               | `20261123120000_account_deletion_photos`                 | `20261123120000_account_deletion_photos.sql`                 | `17c937bfa3994825a2092766e98bb46a` | Verified: content identical                                                                               |
| `20261121040109`               | `20261123130000_age_attestation`                         | `20261123130000_age_attestation.sql`                         | `9d62fdb66ba46f7299811afd216206c5` | Verified: content identical                                                                               |
| `20261121040124`               | `20261123140000_age_attestation_enforcement`             | `20261123140000_age_attestation_enforcement.sql`             | `ccd048721b624212ba0b688eb7e41694` | Verified: content identical                                                                               |
| `20261128185207`               | `20261123150000_payment_account_registry`                | `20261123150000_payment_account_registry.sql`                | `d79a8d6be38d6d080566448ba4b544a3` | Verified: content identical                                                                               |
| `20261128185411`               | `20261123160000_financial_config_versions`               | `20261123160000_financial_config_versions.sql`               | `6ddde63ede14113c0e1a312784b02d76` | Verified: content identical                                                                               |
| `20261128185623`               | `20261123170000_retry_rejected_livekit_joins`            | `20261123170000_retry_rejected_livekit_joins.sql`            | `9665176cb1057fcf9dda211519735b28` | Verified: content identical                                                                               |
| `20261128185627`               | `20261124160000_token_subscription_entitlements`         | `20261124160000_token_subscription_entitlements.sql`         | `a65d0f60fb548bec21c2ffa8a0cadcad` | Verified: content identical                                                                               |
| `20261128185631`               | `20261124173000_rewind_allowance`                        | `20261124173000_rewind_allowance.sql`                        | `f227927d3d60ed6513a9101032d075c2` | Verified: content identical                                                                               |
| `20261128190047`               | `20261126090000_booking_token_holds`                     | `20261126090000_booking_token_holds.sql`                     | `faad4f643877f9ced36eea5586e63f72` | Verified: content identical                                                                               |
| `20261128190342`               | `20261126100000_play_billing_purchases`                  | `20261126100000_play_billing_purchases.sql`                  | `b218f38ed9bc5af102a8ee361134902b` | Verified: content identical                                                                               |
| `20261128190603`               | `20261126110000_admin_role_tiers`                        | `20261126110000_admin_role_tiers.sql`                        | `1d27f8d91dec73d8820e6d92bd8a4733` | Verified: content identical                                                                               |
| `20261128190607`               | `20261126120000_booking_expiry_job`                      | `20261126120000_booking_expiry_job.sql`                      | `a8b12cf5a42cfc2bd9e992ef125a59fc` | Verified: content identical                                                                               |
| `20261128190611`               | `20261126130000_revoke_anon_social_reads`                | `20261126130000_revoke_anon_social_reads.sql`                | `6e8dacf2b794c173047f1430a1212819` | Verified: content identical                                                                               |
| `20261128190947`               | `20261126140000_booking_checkin_and_settlement`          | `20261126140000_booking_checkin_and_settlement.sql`          | `2eaae502dcea52d8210959a4f545430c` | Verified: content identical                                                                               |
| `20261128191208`               | `20261126150000_live_room_for_restricted`                | `20261126150000_live_room_for_restricted.sql`                | `fc2943e3ad8086e6b670ee813818e690` | Verified: content identical                                                                               |
| `20261128191213`               | `20261126160000_booking_settlement_reversal`             | `20261126160000_booking_settlement_reversal.sql`             | `97cc66ab8412d5e525440225819f7e67` | Verified: content identical                                                                               |
| `20261128191217`               | `20261126170000_reconciliation_keeps_release_rules`      | `20261126170000_reconciliation_keeps_release_rules.sql`      | `dfaea45c5195a675d889f228d847288d` | Verified: content identical                                                                               |
| `20261128191220`               | `20261127100000_explicit_api_role_grants`                | `20261127100000_explicit_api_role_grants.sql`                | `4bb9e7ee23399af04deee7e0470dfbe9` | Verified: content identical                                                                               |
| `20261128191431`               | `20261128090000_contact_info_guard`                      | `20261128090000_contact_info_guard.sql`                      | `41395587ca116e101a4d8807db96e569` | Verified: content identical                                                                               |
| `20261128191435`               | `20261128100000_booking_otp_release`                     | `20261128100000_booking_otp_release.sql`                     | `14fe3a86e64a5ad746a63635f1bcf0fb` | Verified: content identical                                                                               |
| `20261128191440`               | `20261128110000_no_show_respects_meetup_evidence`        | none (see below)                                             | `8f7e9822d610d277a26265c9f8f0599a` | Verified: no file with this content; body = `20261201120000_…_forward.sql` from the function signature on |
| `20261128191534`               | `20261128120000_contact_guard_v2`                        | `20261129180000_contact_guard_v2.sql`                        | `43884e1e300265fecb522c30fb22561c` | Verified **alias**: same content as this file under another name                                          |

**45 rows** match a repository file of the same name byte-for-byte (ignoring whitespace).

### The `contact_guard_v2` alias

Staging row `20261128191534` is named `20261128120000_contact_guard_v2`. No repository file has that name. Its
content hash (`43884e1e300265fecb522c30fb22561c`) equals `20261129180000_contact_guard_v2.sql`. **Contact guard v2 is
applied on staging under the alias.** Never apply `20261129180000_contact_guard_v2.sql` to staging, and never rename
or insert a `schema_migrations` row by hand.

### The `20261128110000_no_show_respects_meetup_evidence` row

Staging row `20261128191440` has no repository file with the same content. From the text
`public.booking_confirm_meetup(p_booking uuid)` to the end, its whitespace-stripped MD5
(`525fc5ab638813cce6887f58204ef645`) equals the same span of
`20261201120000_no_show_respects_meetup_evidence_forward.sql`. The only differences are the header comment and
`create function` (staging) versus `create or replace function` (the forward file), which is why the forward file is
safe to apply on staging.

## Not applied on staging (21 repository files)

Every other repository file is absent from staging's `schema_migrations` (by name and by content):

| Repository file                                           | MD5 (no whitespace)                |
| --------------------------------------------------------- | ---------------------------------- |
| `20261129170000_scoped_profile_creation`                  | `6b3fdc4b39e8f479025a2ba26c973fc2` |
| `20261130100000_disable_demo_mode`                        | `96b9d3d1b0611011caf74da5b07993ca` |
| `20261130110000_push_device_registry`                     | `fb64aa3fd547d1e1262976c2806608bc` |
| `20261130120000_push_device_account_switch`               | `2186af5911eaaef24be6628245077316` |
| `20261201100000_booking_meeting_place`                    | `09d6b29cad29f5afc071640dcfdafcfd` |
| `20261201110000_meeting_place_coordinate_retention`       | `0a6761143028a935bb2f44d04c2a7673` |
| `20261201120000_no_show_respects_meetup_evidence_forward` | `64b0e82899ef1e2702ccff2ba46a3af2` |
| `20261202100000_contact_guard_v3_false_positives`         | `85e4561723eebdf73c1ea9cdd338bbec` |
| `20261203090000_verification_and_companion_eligibility`   | `c2a244f91ba9a3f1f2ea8caaaa8e5c81` |
| `20261203100000_earnings_ledgers_and_gifts`               | `d875c5154cd520e23f4143a0691b8b2d` |
| `20261203110000_companion_withdrawals`                    | `cddfe235053e2c98df9b35a094c7d311` |
| `20261203112000_concurrency_hardening`                    | `c4bff3a9b4a8032d90987b4e3085b6b7` |
| `20261203120000_web_token_payments`                       | `be8f8b1d95e19256648da096f31fba09` |
| `20261203130000_audit_fixes`                              | `66db5594a338250ed81784f43faad54f` |
| `20261203140000_my_verification_progress`                 | `fc54da095fb7f7c7e41312a5415e012f` |
| `20261203150000_contact_guard_v4_conversation`            | `c74a45d364ae3f60d0a1b5a2c7f8bfe4` |
| `20261203160000_booking_messages_page`                    | `ea0fa583e7cdb7653fdeebb8a6a894b0` |
| `20261203170000_contact_guard_v4_serialize`               | `7fe1f565287b4455ac108494853b3b57` |
| `20261203180000_contact_guard_v5_context`                 | `59404fa77a74abd9dac8e83100eeb107` |
| `20261203190000_booking_messages_after`                   | `7ce616a81f7475d5003a0040848d4fd5` |
| `20261203200000_contact_guard_v6_attached_exemption`      | `278207e451601620ec3a651e03cdb8b8` |

`20261129170000_scoped_profile_creation` onward is the list in `docs/DEPLOYMENT_MIGRATION_ORDER.md`.

## What this ledger does not establish

- It records `schema_migrations` rows, not the live schema. A manual change made outside migrations would not show
  here. Before applying anything, also compare the live function bodies that the next migrations replace
  (`private.contact_info`, `private.contact_message`, `public.booking_jobs_no_show`) with the expected versions.
- It is a point-in-time snapshot (2026-12-03 17:48 UTC).
