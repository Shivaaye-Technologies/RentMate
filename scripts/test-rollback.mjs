#!/usr/bin/env node
// Rehearses the rollback SQL in docs/rollback/ on throwaway PGlite databases, newest step first. For each step: apply
// every migration, run the rollback files from the newest down to this step, check the schema matches a database
// that never had those migrations, run the earlier SQL suites, then re-apply the migrations and run their own suites.
// Never touches a real database.
//
// With no settings it runs every step in one process (as CI does). The full rehearsal takes hours, so it can also run
// resumably, keeping a record of finished steps (the steps are independent: each builds its own throwaway databases):
//   ROLLBACK_PROGRESS=<file>  record each finished step in <file> and skip steps already recorded there. The record is
//                             bound to a fingerprint of this script, the stubs, every migration, every rollback file
//                             and every suite: if any of them changed, the run refuses to reuse the record.
//   ROLLBACK_STEPS=<a>-<b>    with ROLLBACK_PROGRESS, run only steps a..b (1-based, newest first), e.g. a chunk.
//   ROLLBACK_VERIFY=1         with ROLLBACK_PROGRESS, run nothing: check the record is complete, unedited (each entry
//                             carries a hash that catches accidental edits and corruption; it is not a signature), for the
//                             current files, with every step finished exactly once and passing; print it; exit 0 or 1.
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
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
    // Rolled back, the Send SMS hook has no gate (switch the hook off in Supabase first; see the rollback file).
    migrations: ["20261218120000_sms_hook_limits.sql"],
    rollback: "docs/rollback/20261218_sms_hook_limits.rollback.sql",
    suites: ["sms_hook_limits.sql", "integration_secret_strength.sql", "schema_security_audit.sql"],
  },
  {
    // Rolled back, job runners have no lease or heartbeat (they treat it as "not configured"); the jobs are unchanged.
    migrations: ["20261218110000_job_heartbeats.sql"],
    rollback: "docs/rollback/20261218_job_heartbeats.rollback.sql",
    suites: [
      "job_heartbeats.sql",
      "booking_expiry_job.sql",
      "integration_secret_strength.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    // Rolled back, marketplace chat is no longer gated by verification enforcement.
    migrations: ["20261218100000_marketplace_chat_verification.sql"],
    rollback: "docs/rollback/20261218_marketplace_chat_verification.rollback.sql",
    // verification_eligibility.sql and contact_guard_channels.sql are rehearsed in their own steps (20261203090000
    // and 20261212090000); in this cumulative stage the first is timing-dependent (see 20261203140000 below) and the
    // second runs after the live-room closure is back.
    suites: [
      "marketplace_chat_verification.sql",
      "marketplace.sql",
      "booking_chat_history.sql",
      "schema_security_audit.sql",
    ],
  },
  {
    // Rolled back, deleting an account erases the token wallet and ledger again (token_wallet.sql checks either rule).
    migrations: ["20261218090000_financial_records_survive_deletion.sql"],
    rollback: "docs/rollback/20261218_financial_records_survive_deletion.rollback.sql",
    suites: [
      "financial_records_retained.sql",
      "token_wallet.sql",
      "account_deletion_photos.sql",
      "recovery_codes_and_retention.sql",
      "booking_token_holds.sql",
      "companion_withdrawals.sql",
      "schema_security_audit.sql",
    ],
  },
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

// Live rooms are closed by 20261212100000_live_rooms_closed (task 1b). The suites npm run test:db runs with the closure
// rolled back inside their own transaction (scripts/test-db.mjs, LIVE_REOPENED) test live rooms as an open feature, so
// here too, while the closure is applied in the database, they run with it rolled back inside a transaction that is
// itself rolled back afterwards: nothing it does stays, and live_rooms_closed.sql still runs against the closed state.
const LIVE_MIGRATION = "20261212100000_live_rooms_closed.sql";
const LIVE_REOPENED = (() => {
  const m = read("scripts/test-db.mjs").match(/const LIVE_REOPENED = new Set\(\[([^\]]*)\]\)/);
  if (!m) throw new Error("LIVE_REOPENED not found in scripts/test-db.mjs");
  return new Set([...m[1].matchAll(/"([^"]+\.sql)"/g)].map((x) => x[1]));
})();
const reopenLive = read("docs/rollback/20261212_live_rooms_closed.rollback.sql").replace(
  /^(begin|commit);$/gm,
  "",
);
if (!/grant execute on function public\.live_start_stream/.test(reopenLive))
  throw new Error("live rollback not found");

async function suite(db, test, liveClosed = false) {
  const reopen = liveClosed && LIVE_REOPENED.has(test);
  const tag = reopen ? " [live rooms reopened in a rolled-back transaction]" : "";
  try {
    await db.exec((reopen ? `begin;\n${reopenLive}\n` : "") + read(`supabase/tests/${test}`));
    if (reopen) await db.exec("rollback");
    return { ok: false, line: `${test}: did not report results${tag}` };
  } catch (e) {
    if (reopen) await db.exec("rollback");
    const results = String(e.message)
      .replace(/^.*RESULTS:\s*/s, "")
      .split(/;\s*/)
      .filter(Boolean);
    const bad = results.filter((r) => !r.startsWith("ok"));
    return {
      ok: bad.length === 0 && /ROLLED BACK/.test(e.message),
      line: `${test}: ${results.length - bad.length}/${results.length} ok${bad.length ? ` (${bad.join("; ")})` : ""}${tag}`,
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

const standaloneMigrations = STEPS.filter((s) => s.standalone).flatMap((s) => s.migrations);

/** The steps step i rolls back: itself and every newer one (a standalone step only itself). */
const undoneBy = (i) =>
  STEPS[i].standalone ? [STEPS[i]] : STEPS.slice(0, i + 1).filter((s) => !s.standalone);
const labelOf = (i) =>
  undoneBy(i)
    .map((s) => s.rollback.replace("docs/rollback/", ""))
    .join(" + ");

/** One step, exactly as the rehearsal has always run it. Prints its lines and returns them with the step's verdict. */
async function runStep(i) {
  const out = [];
  const log = (line) => {
    console.log(line);
    out.push(line);
  };
  let failed = false;
  const step = STEPS[i];
  const undone = undoneBy(i);
  // Grants are not part of SHAPE, so a standalone grants step can be left out of the "never had it" database.
  const skip = [...undone.flatMap((s) => s.migrations), ...(step.standalone ? [] : standaloneMigrations)];
  const label = labelOf(i);
  const never = await fresh(skip);
  const before = await shape(never);
  await never.close();
  const db = await fresh([]);
  for (const s of undone) await db.exec(read(s.rollback));
  // Whether the live-room closure is applied in db right now (it is unless this step rolled it back).
  let liveClosed = !undone.some((s) => s.migrations.includes(LIVE_MIGRATION));
  const after = await shape(db);
  // Privilege revocations from 20261120090000 (SEC-03) are deliberately kept; table grants are not part of SHAPE.
  const missing = before.filter((x) => !after.includes(x));
  const extra = after.filter((x) => !before.includes(x));
  if (missing.length || extra.length) {
    failed = true;
    log(`Rollback ${label} does not restore the previous schema:`);
    for (const x of missing) log(`  missing: ${x}`);
    for (const x of extra) log(`  left over: ${x}`);
  } else {
    log(`Rollback ${label} restores the previous schema (${before.length} objects compared).`);
  }
  if (step.standalone) {
    // The regression suite must notice the missing grants, or it would not have caught the staging bug.
    const r = await suite(db, step.suites[0], liveClosed);
    log(`  after rollback (must fail), ${r.line}`);
    if (r.ok) failed = true;
  } else {
    for (const test of EARLIER_SUITES) {
      const r = await suite(db, test, liveClosed);
      log(`  after rollback, ${r.line}`);
      if (!r.ok) failed = true;
    }
  }
  // Forward again, oldest undone step first.
  for (const s of [...undone].reverse()) {
    for (const f of s.migrations) await db.exec(read(`supabase/migrations/${f}`));
    if (s.migrations.includes(LIVE_MIGRATION)) liveClosed = true;
    // Tables re-created by an older migration lose their grants; the (idempotent) grants migration restores them.
    // Mid-way, newer tables may not exist yet: skip only those statements.
    if (!s.standalone) for (const f of standaloneMigrations) await regrant(db, f);
    for (const test of s.suites) {
      const r = await suite(db, test, liveClosed);
      log(`  after re-applying, ${r.line}`);
      if (!r.ok) failed = true;
    }
  }
  await db.close();
  return { ok: !failed, label, lines: out };
}

const PROGRESS = process.env.ROLLBACK_PROGRESS;
if (!PROGRESS && (process.env.ROLLBACK_STEPS || process.env.ROLLBACK_VERIFY)) {
  console.error("ROLLBACK_STEPS and ROLLBACK_VERIFY need ROLLBACK_PROGRESS (the record file).");
  process.exit(2);
}
if (!PROGRESS) {
  // The original single-process rehearsal.
  let failed = false;
  for (let i = 0; i < STEPS.length; i++) if (!(await runStep(i)).ok) failed = true;
  process.exit(failed ? 1 : 0);
}

// ----- Resumable mode -----
const sha = (x) => createHash("sha256").update(x).digest("hex");
/** Everything a step's result depends on. */
function fingerprint() {
  const files = [
    "scripts/test-rollback.mjs",
    "supabase/tests/supabase_stubs.sql",
    ...migrations.map((f) => `supabase/migrations/${f}`),
    ...new Set(STEPS.map((s) => s.rollback)),
    ...[...new Set([...EARLIER_SUITES, ...STEPS.flatMap((s) => s.suites)])]
      .sort()
      .map((t) => `supabase/tests/${t}`),
  ];
  const h = createHash("sha256");
  for (const f of files) h.update(`${f}\0${sha(read(f))}\n`);
  // The database engine and its extension (both in the PGlite package) and the runtime.
  h.update(`pglite ${sha(readFileSync(join(root, "node_modules/@electric-sql/pglite/package.json")))}\n`);
  h.update(`node ${process.version}\n`);
  return { hash: h.digest("hex"), files: files.length };
}
const entryHash = (fp, n, e) =>
  sha(JSON.stringify([fp, n, e.label, e.ok, e.lines, e.attempt, e.startedAt, e.finishedAt]));

function load(fp) {
  if (!existsSync(PROGRESS)) return { fingerprint: fp, total: STEPS.length, steps: {}, attempts: {} };
  const rec = JSON.parse(readFileSync(PROGRESS, "utf8"));
  if (rec.fingerprint !== fp || rec.total !== STEPS.length) {
    console.error(
      `Refusing to reuse ${PROGRESS}: it was recorded for other files (a migration, rollback, suite or this script ` +
        "changed since). Move it aside and start a new record.",
    );
    process.exit(2);
  }
  for (const [n, e] of Object.entries(rec.steps)) {
    if (e.hash !== entryHash(fp, Number(n), e)) {
      console.error(
        `Refusing to reuse ${PROGRESS}: step ${n}'s entry does not match its hash (edited or corrupted).`,
      );
      process.exit(2);
    }
  }
  return rec;
}
function save(rec) {
  // Write a new file and rename it over the old one, so an interruption never leaves a half-written record.
  const tmp = `${PROGRESS}.tmp`;
  writeFileSync(tmp, JSON.stringify(rec, null, 1));
  renameSync(tmp, PROGRESS);
}
function verify(rec) {
  const problems = [];
  for (let n = 1; n <= STEPS.length; n++) {
    const e = rec.steps[n];
    if (!e) problems.push(`step ${n}: not finished`);
    else if (!e.ok) problems.push(`step ${n}: FAILED`);
    else if (e.label !== labelOf(n - 1)) problems.push(`step ${n}: label does not match the step`);
  }
  const extra = Object.keys(rec.steps).filter((n) => !(Number(n) >= 1 && Number(n) <= STEPS.length));
  if (extra.length) problems.push(`unexpected entries: ${extra.join(", ")}`);
  return problems;
}

const fp = fingerprint();
const lock = `${PROGRESS}.lock`;
if (process.env.ROLLBACK_VERIFY) {
  const rec = load(fp.hash);
  let suites = 0;
  for (let n = 1; n <= STEPS.length; n++) {
    const e = rec.steps[n];
    if (!e) continue;
    const ran = e.lines.filter((l) => /^ {2}after /.test(l)).length;
    suites += ran;
    console.log(
      `${String(n).padStart(2)} ${e.ok ? "PASS" : "FAIL"} attempt ${e.attempt}, ${ran} suite runs, ` +
        `${Math.round((Date.parse(e.finishedAt) - Date.parse(e.startedAt)) / 1000)} s: ${STEPS[n - 1].rollback.replace("docs/rollback/", "")}`,
    );
  }
  const problems = verify(rec);
  const interrupted = Object.entries(rec.attempts)
    .filter(([, a]) => a > 1)
    .map(([n, a]) => `step ${n}: ${a} starts`);
  console.log(`fingerprint ${fp.hash} over ${fp.files} files (${process.version})`);
  console.log(
    `steps finished: ${Object.keys(rec.steps).length}/${STEPS.length}, suite runs recorded: ${suites}`,
  );
  console.log(
    `interrupted starts (restarted from scratch, never counted): ${interrupted.join(", ") || "none"}`,
  );
  console.log(
    problems.length
      ? `INCOMPLETE OR FAILING:\n  ${problems.join("\n  ")}`
      : "COMPLETE: every step finished exactly once and passed.",
  );
  process.exit(problems.length ? 1 : 0);
}

// One runner per record at a time.
function takeLock() {
  // Create the lock file only if it does not exist (atomic), with our pid in it.
  const fd = openSync(lock, "wx");
  writeFileSync(fd, String(process.pid));
  closeSync(fd);
}
try {
  takeLock();
} catch {
  let holder = 0;
  try {
    holder = Number(readFileSync(lock, "utf8"));
  } catch {
    /* removed meanwhile */
  }
  let alive = false;
  if (Number.isInteger(holder) && holder > 0) {
    try {
      process.kill(holder, 0);
      alive = true;
    } catch {
      /* gone */
    }
  }
  if (alive) {
    console.error(`Another rehearsal (pid ${holder}) is using ${PROGRESS}.`);
    process.exit(2);
  }
  // A stale lock (its run was killed, or the file is empty): remove it and take it atomically, so two runs that both
  // found it stale cannot both proceed.
  try {
    unlinkSync(lock);
  } catch {
    /* another run removed it first */
  }
  try {
    takeLock();
  } catch {
    console.error(`Another rehearsal took over ${PROGRESS} at the same moment.`);
    process.exit(2);
  }
}
// Release the lock however this run ends (a refusal below, a failure or success), but only if it is ours.
process.on("exit", () => {
  try {
    if (readFileSync(lock, "utf8") === String(process.pid)) unlinkSync(lock);
  } catch {
    /* already gone */
  }
});
const rec = load(fp.hash);
rec.attempts ??= {};
const [from, to] = (process.env.ROLLBACK_STEPS ?? `1-${STEPS.length}`).split("-").map(Number);
if (!(from >= 1 && to <= STEPS.length && from <= to)) {
  console.error(`ROLLBACK_STEPS must be a range within 1-${STEPS.length}.`);
  process.exit(2);
}
let failed = false;
for (let n = from; n <= to; n++) {
  if (rec.steps[n]) {
    console.log(`step ${n}: already recorded (${rec.steps[n].ok ? "passed" : "FAILED"}), not run again`);
    if (!rec.steps[n].ok) failed = true;
    continue;
  }
  // Count the start before running, so a step killed mid-way shows up as an interrupted start in the record.
  rec.attempts[n] = (rec.attempts[n] ?? 0) + 1;
  save(rec);
  const startedAt = new Date().toISOString();
  console.log(`step ${n}/${STEPS.length} (attempt ${rec.attempts[n]}) started ${startedAt}`);
  let r;
  try {
    r = await runStep(n - 1);
  } catch (err) {
    // The single-process rehearsal would stop here with a failure; record it as one.
    console.log(`  error: ${err?.message ?? err}`);
    r = { ok: false, label: labelOf(n - 1), lines: [`error: ${err?.message ?? err}`] };
  }
  const e = {
    label: r.label,
    ok: r.ok,
    lines: r.lines,
    attempt: rec.attempts[n],
    startedAt,
    finishedAt: new Date().toISOString(),
  };
  e.hash = entryHash(fp.hash, n, e);
  rec.steps[n] = e;
  save(rec);
  console.log(`step ${n}/${STEPS.length} ${r.ok ? "passed" : "FAILED"}, recorded ${e.finishedAt}`);
  if (!r.ok) failed = true;
}
process.exit(failed ? 1 : 0);
