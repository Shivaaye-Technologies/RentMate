#!/usr/bin/env node
// Rehearses the rollback SQL in docs/rollback/ on throwaway PGlite databases, newest step first. For each step: apply
// every migration, run the rollback files from the newest down to this step, check the schema matches a database
// that never had those migrations, run the earlier SQL suites, then re-apply the migrations and run their own suites.
// Never touches a real database.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
const migrations = readdirSync(join(root, "supabase/migrations")).sort();

/** Newest first. Each step undoes `migrations` with `rollback`; `suites` test those migrations once re-applied. */
const STEPS = [
  {
    // Rolled back, live rooms are open again: EARLIER_SUITES (live_foundation.sql among them) prove it.
    migrations: ["20261212100000_live_rooms_closed.sql"],
    rollback: "docs/rollback/20261212_live_rooms_closed.rollback.sql",
    suites: [
      "live_rooms_closed.sql",
      "api_role_grants.sql",
      "marketplace.sql",
      "booking_chat_history.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261212090000_contact_guard_remaining_channels.sql"],
    rollback: "docs/rollback/20261212_contact_guard_remaining_channels.rollback.sql",
    suites: [
      "contact_guard_channels.sql",
      "contact_guard_v14.sql",
      "marketplace.sql",
      "calls_and_live_rooms.sql",
      "booking_chat_history.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261211090000_contact_guard_v14_payments_lookalikes_and_runs.sql"],
    rollback: "docs/rollback/20261211_contact_guard_v14.rollback.sql",
    suites: [
      "contact_guard_v14.sql",
      "contact_guard_v13.sql",
      "contact_guard_v12.sql",
      "contact_guard_v11.sql",
      "contact_guard_v10.sql",
      "contact_guard_v9.sql",
      "contact_guard_v8.sql",
      "contact_guard_v7.sql",
      "contact_guard_v6.sql",
      "contact_guard_v5.sql",
      "contact_guard_v4.sql",
      "booking_chat_history.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261208090000_contact_guard_v13_number_runs_and_bank_intent.sql"],
    rollback: "docs/rollback/20261208_contact_guard_v13.rollback.sql",
    suites: [
      "contact_guard_v13.sql",
      "contact_guard_v12.sql",
      "contact_guard_v11.sql",
      "contact_guard_v10.sql",
      "contact_guard_v9.sql",
      "contact_guard_v8.sql",
      "contact_guard_v7.sql",
      "contact_guard_v6.sql",
      "contact_guard_v5.sql",
      "contact_guard_v4.sql",
      "booking_chat_history.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261207190000_contact_guard_v12_bank_prices_and_spellings.sql"],
    rollback: "docs/rollback/20261207_contact_guard_v12.rollback.sql",
    suites: [
      "contact_guard_v12.sql",
      "contact_guard_v11.sql",
      "contact_guard_v10.sql",
      "contact_guard_v9.sql",
      "contact_guard_v8.sql",
      "contact_guard_v7.sql",
      "contact_guard_v6.sql",
      "contact_guard_v5.sql",
      "contact_guard_v4.sql",
      "booking_chat_history.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261207120000_contact_guard_v11_windows_and_lookalikes.sql"],
    rollback: "docs/rollback/20261207_contact_guard_v11.rollback.sql",
    suites: [
      "contact_guard_v11.sql",
      "contact_guard_v10.sql",
      "contact_guard_v9.sql",
      "contact_guard_v8.sql",
      "contact_guard_v7.sql",
      "contact_guard_v6.sql",
      "contact_guard_v5.sql",
      "contact_guard_v4.sql",
      "booking_chat_history.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261205180000_contact_guard_v10_separators_and_lookalikes.sql"],
    rollback: "docs/rollback/20261205_contact_guard_v10.rollback.sql",
    suites: [
      "contact_guard_v10.sql",
      "contact_guard_v9.sql",
      "contact_guard_v8.sql",
      "contact_guard_v7.sql",
      "contact_guard_v6.sql",
      "contact_guard_v5.sql",
      "contact_guard_v4.sql",
      "booking_chat_history.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261205090000_contact_guard_v9_normalise_and_order.sql"],
    rollback: "docs/rollback/20261205_contact_guard_v9.rollback.sql",
    suites: [
      "contact_guard_v9.sql",
      "contact_guard_v8.sql",
      "contact_guard_v7.sql",
      "contact_guard_v6.sql",
      "contact_guard_v5.sql",
      "contact_guard_v4.sql",
      "booking_chat_history.sql",
      "booking_chat_catchup.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261204120000_contact_guard_v8_whole_sentence.sql"],
    rollback: "docs/rollback/20261204_contact_guard_v8.rollback.sql",
    suites: [
      "contact_guard_v8.sql",
      "contact_guard_v7.sql",
      "contact_guard_v6.sql",
      "contact_guard_v5.sql",
      "contact_guard_v4.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261204090000_contact_guard_v7_anchored_exemption.sql"],
    rollback: "docs/rollback/20261204_contact_guard_v7.rollback.sql",
    // contact_guard_v7.sql expects version 7; the earlier steps re-apply only up to v6 and run their own suites.
    suites: [
      "contact_guard_v7.sql",
      "contact_guard_v6.sql",
      "contact_guard_v5.sql",
      "contact_guard_v4.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261203200000_contact_guard_v6_attached_exemption.sql"],
    rollback: "docs/rollback/20261203_contact_guard_v6.rollback.sql",
    // contact_guard_v6.sql expects version 6; the earlier steps re-apply only up to v5 and run their own suites.
    suites: [
      "contact_guard_v6.sql",
      "contact_guard_v5.sql",
      "contact_guard_v4.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261203190000_booking_messages_after.sql"],
    rollback: "docs/rollback/20261203_booking_messages_after.rollback.sql",
    suites: ["booking_chat_catchup.sql", "booking_chat_history.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261203180000_contact_guard_v5_context.sql"],
    rollback: "docs/rollback/20261203_contact_guard_v5.rollback.sql",
    // contact_guard_v5.sql expects version 5 behaviour; the earlier steps re-apply only v4 and run contact_guard_v4.sql.
    suites: [
      "contact_guard_v5.sql",
      "contact_guard_v4.sql",
      "contact_guard_v3.sql",
      "contact_guard_v2.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    migrations: ["20261203170000_contact_guard_v4_serialize.sql"],
    rollback: "docs/rollback/20261203_contact_guard_v4_serialize.rollback.sql",
    suites: ["contact_guard_v4.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261203160000_booking_messages_page.sql"],
    rollback: "docs/rollback/20261203_booking_messages_page.rollback.sql",
    suites: ["booking_chat_history.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261203150000_contact_guard_v4_conversation.sql"],
    rollback: "docs/rollback/20261203_contact_guard_v4.rollback.sql",
    suites: ["contact_guard_v4.sql", "contact_guard_v3.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261203140000_my_verification_progress.sql"],
    rollback: "docs/rollback/20261203_my_verification_progress.rollback.sql",
    // verification_eligibility.sql is rehearsed in its own step (20261203090000). Added here it failed 2 of 11 cumulative
    // stages once (companion approval) yet passed when each stage ran alone: a pre-existing, order/timing-dependent
    // flake recorded in docs/RENTMATE_FULL_APP_AUDIT.md, not something this function changes.
    suites: ["verification_progress.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261203130000_audit_fixes.sql"],
    rollback: "docs/rollback/20261203_audit_fixes.rollback.sql",
    suites: ["audit_fixes.sql", "calls_and_live_rooms.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261203120000_web_token_payments.sql"],
    rollback: "docs/rollback/20261203_web_token_payments.rollback.sql",
    suites: ["web_token_payments.sql", "financial_config_versions.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261203112000_concurrency_hardening.sql"],
    rollback: "docs/rollback/20261203_concurrency_hardening.rollback.sql",
    suites: ["companion_withdrawals.sql", "earnings_and_gifts.sql"],
  },
  {
    migrations: ["20261203110000_companion_withdrawals.sql"],
    rollback: "docs/rollback/20261203_companion_withdrawals.rollback.sql",
    suites: ["companion_withdrawals.sql", "earnings_and_gifts.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261203100000_earnings_ledgers_and_gifts.sql"],
    rollback: "docs/rollback/20261203_earnings_ledgers_and_gifts.rollback.sql",
    suites: ["earnings_and_gifts.sql", "booking_settlement_reversal.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261203090000_verification_and_companion_eligibility.sql"],
    rollback: "docs/rollback/20261203_verification_and_companion_eligibility.rollback.sql",
    suites: ["verification_eligibility.sql", "booking_token_holds.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261201120000_no_show_respects_meetup_evidence_forward.sql"],
    rollback: "docs/rollback/20261201_no_show_respects_meetup_evidence_forward.rollback.sql",
    suites: ["booking_otp_release.sql", "booking_no_show_evidence.sql", "schema_security_audit.sql"],
  },
  {
    migrations: [
      "20261201100000_booking_meeting_place.sql",
      "20261201110000_meeting_place_coordinate_retention.sql",
    ],
    rollback: "docs/rollback/20261201_booking_meeting_place.rollback.sql",
    suites: ["booking_meeting_place.sql", "schema_security_audit.sql"],
  },
  {
    migrations: ["20261128100000_booking_otp_release.sql"],
    rollback: "docs/rollback/20261128_booking_otp_release.rollback.sql",
    suites: ["booking_checkin_and_settlement.sql", "booking_otp_release.sql", "schema_security_audit.sql"],
  },
  {
    migrations: [
      "20261128090000_contact_info_guard.sql",
      "20261129180000_contact_guard_v2.sql",
      "20261202100000_contact_guard_v3_false_positives.sql",
    ],
    rollback: "docs/rollback/20261128_contact_info_guard.rollback.sql",
    suites: [
      "rls_flow.sql",
      "marketplace.sql",
      "contact_info_guard.sql",
      "contact_guard_v2.sql",
      "contact_guard_v3.sql",
    ],
  },
  {
    // Standalone: rehearsed on its own and kept applied while older steps are rehearsed. Without these grants the
    // app's tables are unreadable on current Supabase defaults, so no earlier state can pass the suites without them.
    standalone: true,
    migrations: ["20261127100000_explicit_api_role_grants.sql"],
    rollback: "docs/rollback/20261127_explicit_api_role_grants.rollback.sql",
    suites: ["api_role_grants.sql", "rls_flow.sql", "audit_hardening.sql"],
  },
  {
    migrations: [
      "20261126160000_booking_settlement_reversal.sql",
      "20261126170000_reconciliation_keeps_release_rules.sql",
    ],
    rollback: "docs/rollback/20261126_booking_settlement_reversal.rollback.sql",
    suites: [
      "booking_token_holds.sql",
      "booking_checkin_and_settlement.sql",
      "booking_settlement_reversal.sql",
    ],
  },
  {
    migrations: ["20261126150000_live_room_for_restricted.sql"],
    rollback: "docs/rollback/20261126_live_room_for_restricted.rollback.sql",
    suites: ["calls_and_live_rooms.sql", "guest_host_mutes.sql", "live_room_for_restricted.sql"],
  },
  {
    migrations: ["20261126140000_booking_checkin_and_settlement.sql"],
    rollback: "docs/rollback/20261126_booking_checkin_and_settlement.rollback.sql",
    suites: ["booking_expiry_job.sql", "booking_checkin_and_settlement.sql"],
  },
  {
    migrations: ["20261126130000_revoke_anon_social_reads.sql"],
    rollback: "docs/rollback/20261126_revoke_anon_social_reads.rollback.sql",
    suites: ["rls_flow.sql", "marketplace.sql"],
  },
  {
    migrations: ["20261126120000_booking_expiry_job.sql"],
    rollback: "docs/rollback/20261126_booking_expiry_job.rollback.sql",
    suites: ["booking_token_holds.sql", "booking_expiry_job.sql"],
  },
  {
    migrations: ["20261126110000_admin_role_tiers.sql"],
    rollback: "docs/rollback/20261126_admin_role_tiers.rollback.sql",
    suites: ["live_foundation.sql", "admin_mfa.sql", "admin_role_tiers.sql"],
  },
  {
    migrations: ["20261126100000_play_billing_purchases.sql"],
    rollback: "docs/rollback/20261126_play_billing_purchases.rollback.sql",
    suites: ["token_wallet.sql", "token_subscription_entitlements.sql", "play_billing_purchases.sql"],
  },
  {
    migrations: ["20261126090000_booking_token_holds.sql"],
    rollback: "docs/rollback/20261126_booking_token_holds.rollback.sql",
    suites: ["marketplace.sql", "token_wallet.sql", "booking_token_holds.sql"],
  },
  {
    migrations: ["20261124173000_rewind_allowance.sql"],
    rollback: "docs/rollback/20261124_rewind_allowance.rollback.sql",
    suites: ["token_subscription_entitlements.sql"],
  },
  {
    migrations: ["20261123170000_retry_rejected_livekit_joins.sql"],
    rollback: "docs/rollback/20261123_retry_rejected_livekit_joins.rollback.sql",
    suites: ["calls_and_live_rooms.sql"],
  },
  {
    migrations: ["20261123140000_age_attestation_enforcement.sql"],
    rollback: "docs/rollback/20261123_age_attestation_enforcement.rollback.sql",
    suites: ["age_attestation.sql", "age_attestation_enforcement.sql", "age_attestation_abuse.sql"],
  },
  {
    migrations: ["20261123130000_age_attestation.sql"],
    rollback: "docs/rollback/20261123_age_attestation.rollback.sql",
    suites: ["age_attestation.sql"],
  },
  {
    migrations: ["20261123120000_account_deletion_photos.sql"],
    rollback: "docs/rollback/20261123_account_deletion_photos.rollback.sql",
    suites: ["account_deletion_photos.sql"],
  },
  {
    migrations: ["20261123110000_photo_privacy.sql"],
    rollback: "docs/rollback/20261123_photo_privacy.rollback.sql",
    suites: ["photo_privacy.sql"],
  },
  {
    migrations: ["20261123100000_integration_secret_strength.sql"],
    rollback: "docs/rollback/20261123_integration_secret_strength.rollback.sql",
    suites: ["integration_secret_strength.sql"],
  },
  {
    migrations: ["20261123090000_guest_host_mutes.sql"],
    rollback: "docs/rollback/20261123_guest_host_mutes.rollback.sql",
    suites: ["guest_host_mutes.sql"],
  },
  {
    migrations: ["20261122090000_recovery_codes_and_retention.sql"],
    rollback: "docs/rollback/20261122_recovery_codes_and_retention.rollback.sql",
    suites: ["recovery_codes_and_retention.sql"],
  },
  {
    migrations: ["20261121100000_admin_mfa.sql"],
    rollback: "docs/rollback/20261121_admin_mfa.rollback.sql",
    suites: ["admin_mfa.sql"],
  },
  {
    migrations: ["20261121090000_calls_and_live_rooms.sql"],
    rollback: "docs/rollback/20261121_calls_and_live_rooms.rollback.sql",
    // The latest webhook regression suite runs after the dependent retry migration is re-applied
    // in its own step above; running it here would test the intentionally restored older function.
    suites: [],
  },
  {
    migrations: ["20261124160000_token_subscription_entitlements.sql"],
    rollback: "docs/rollback/20261124_token_subscription_entitlements.rollback.sql",
    // The entitlement suite now includes rewind assertions and must run only after
    // the later rewind migration has been re-applied in its own step.
    suites: ["token_wallet.sql"],
  },
  {
    migrations: ["20261120090000_audit_hardening.sql", "20261120100000_token_wallet.sql"],
    rollback: "docs/rollback/20261120_audit_hardening_and_wallet.rollback.sql",
    suites: ["audit_hardening.sql"],
  },
];
const EARLIER_SUITES = ["rls_flow.sql", "live_foundation.sql", "marketplace.sql"];

async function fresh(skip) {
  const db = new PGlite({ extensions: { btree_gist } });
  await db.exec(read("supabase/tests/supabase_stubs.sql"));
  for (const f of migrations) if (!skip.includes(f)) await db.exec(read(`supabase/migrations/${f}`));
  return db;
}

// Shape of everything a migration can change: functions (with body hash and grants), policies, triggers, tables, columns.
const SHAPE = `
  select 'fn ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') '
         || md5(pg_get_functiondef(p.oid)) || ' '
         || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), '') as x
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')
  union all select 'policy ' || polrelid::regclass || ' ' || polname from pg_policy
  union all select 'trigger ' || tgrelid::regclass || ' ' || tgname from pg_trigger where not tgisinternal
  union all select 'table ' || schemaname || '.' || tablename from pg_tables where schemaname in ('public', 'private')
  union all select 'column ' || table_schema || '.' || table_name || '.' || column_name
  from information_schema.columns where table_schema in ('public', 'private')
  union all select 'publication ' || tablename from pg_publication_tables where pubname = 'supabase_realtime'
  order by 1`;
const shape = async (db) => (await db.query(SHAPE)).rows.map((r) => r.x);

async function suite(db, test) {
  try {
    await db.exec(read(`supabase/tests/${test}`));
    return { ok: false, line: `${test}: did not report results` };
  } catch (e) {
    const results = String(e.message)
      .replace(/^.*RESULTS:\s*/s, "")
      .split(/;\s*/)
      .filter(Boolean);
    const bad = results.filter((r) => !r.startsWith("ok"));
    return {
      ok: bad.length === 0 && /ROLLED BACK/.test(e.message),
      line: `${test}: ${results.length - bad.length}/${results.length} ok${bad.length ? ` (${bad.join("; ")})` : ""}`,
    };
  }
}

async function regrant(db, file) {
  const statements = read(`supabase/migrations/${file}`)
    .replace(/--.*$/gm, "")
    .split(";")
    .map((x) => x.trim())
    .filter(Boolean);
  for (const sql of statements) {
    try {
      await db.exec(sql);
    } catch (e) {
      if (!/does not exist/.test(String(e.message))) throw e;
    }
  }
}

let failed = false;
const standaloneMigrations = STEPS.filter((s) => s.standalone).flatMap((s) => s.migrations);
for (let i = 0; i < STEPS.length; i++) {
  const step = STEPS[i];
  const undone = step.standalone ? [step] : STEPS.slice(0, i + 1).filter((s) => !s.standalone);
  // Grants are not part of SHAPE, so a standalone grants step can be left out of the "never had it" database.
  const skip = [...undone.flatMap((s) => s.migrations), ...(step.standalone ? [] : standaloneMigrations)];
  const label = undone.map((s) => s.rollback.replace("docs/rollback/", "")).join(" + ");
  const before = await shape(await fresh(skip));
  const db = await fresh([]);
  for (const s of undone) await db.exec(read(s.rollback));
  const after = await shape(db);
  // Privilege revocations from 20261120090000 (SEC-03) are deliberately kept; table grants are not part of SHAPE.
  const missing = before.filter((x) => !after.includes(x));
  const extra = after.filter((x) => !before.includes(x));
  if (missing.length || extra.length) {
    failed = true;
    console.log(`Rollback ${label} does not restore the previous schema:`);
    for (const x of missing) console.log(`  missing: ${x}`);
    for (const x of extra) console.log(`  left over: ${x}`);
  } else {
    console.log(`Rollback ${label} restores the previous schema (${before.length} objects compared).`);
  }
  if (step.standalone) {
    // The regression suite must notice the missing grants, or it would not have caught the staging bug.
    const r = await suite(db, step.suites[0]);
    console.log(`  after rollback (must fail), ${r.line}`);
    if (r.ok) failed = true;
  } else {
    for (const test of EARLIER_SUITES) {
      const r = await suite(db, test);
      console.log(`  after rollback, ${r.line}`);
      if (!r.ok) failed = true;
    }
  }
  // Forward again, oldest undone step first.
  for (const s of [...undone].reverse()) {
    for (const f of s.migrations) await db.exec(read(`supabase/migrations/${f}`));
    // Tables re-created by an older migration lose their grants; the (idempotent) grants migration restores them.
    // Mid-way, newer tables may not exist yet: skip only those statements.
    if (!s.standalone) for (const f of standaloneMigrations) await regrant(db, f);
    for (const test of s.suites) {
      const r = await suite(db, test);
      console.log(`  after re-applying, ${r.line}`);
      if (!r.ok) failed = true;
    }
  }
}
process.exit(failed ? 1 : 0);
