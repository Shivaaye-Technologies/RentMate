#!/usr/bin/env node
// Applies every migration to a throwaway in-memory Postgres (PGlite) and runs the SQL permission tests. Never touches a real database.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
// btree_gist backs the booking overlap constraint (installed on Supabase by the marketplace migration).
const db = new PGlite({ extensions: { btree_gist } });
let failed = false;

await db.exec(read("supabase/tests/supabase_stubs.sql"));
for (const file of readdirSync(join(root, "supabase/migrations")).sort()) {
  try {
    await db.exec(read(`supabase/migrations/${file}`));
  } catch (e) {
    console.error(`Migration failed: ${file}\n  ${e.message}`);
    process.exit(1);
  }
}
console.log("Migrations applied.");

// Live rooms were closed by 20261212100000_live_rooms_closed (task 1b); live_rooms_closed.sql proves the closed state.
// These suites test live rooms as an open feature (and some also test other things alongside), so they run with the
// closure rolled back inside their own transaction (see the loop below).
const LIVE_REOPENED = new Set([
  "live_foundation.sql",
  "no_adult_content.sql",
  "policy_audit.sql",
  "calls_and_live_rooms.sql",
  "guest_host_mutes.sql",
  "live_room_for_restricted.sql",
  "audit_fixes.sql",
  "contact_guard_channels.sql",
]);
const reopenLive = read("docs/rollback/20261212_live_rooms_closed.rollback.sql").replace(
  /^(begin|commit);$/gm,
  "",
);
if (!/grant execute on function public\.live_start_stream/.test(reopenLive))
  throw new Error("live rollback not found");

for (const test of [
  "rls_flow.sql",
  "demo_mode_disabled.sql",
  "discover_activity.sql",
  "profile_details.sql",
  "live_foundation.sql",
  "no_adult_content.sql",
  "policy_audit.sql",
  "marketplace.sql",
  "audit_hardening.sql",
  "token_wallet.sql",
  "token_subscription_entitlements.sql",
  "payment_account_registry.sql",
  "financial_config_versions.sql",
  "calls_and_live_rooms.sql",
  "admin_mfa.sql",
  "recovery_codes_and_retention.sql",
  "guest_host_mutes.sql",
  "integration_secret_strength.sql",
  "photo_privacy.sql",
  "account_deletion_photos.sql",
  "age_attestation.sql",
  "age_attestation_enforcement.sql",
  "age_attestation_abuse.sql",
  "booking_token_holds.sql",
  "play_billing_purchases.sql",
  "admin_role_tiers.sql",
  "booking_expiry_job.sql",
  "contact_info_guard.sql",
  "contact_guard_v2.sql",
  "contact_guard_v3.sql",
  "booking_otp_release.sql",
  "booking_no_show_evidence.sql",
  "booking_meeting_place.sql",
  "booking_checkin_and_settlement.sql",
  "live_room_for_restricted.sql",
  "booking_settlement_reversal.sql",
  "api_role_grants.sql",
  "schema_security_audit.sql",
  "push_device_account_switch.sql",
  "verification_eligibility.sql",
  "verification_progress.sql",
  "earnings_and_gifts.sql",
  "companion_withdrawals.sql",
  "web_token_payments.sql",
  "audit_fixes.sql",
  "cross_client_parity.sql",
  "contact_guard_v4.sql",
  "contact_guard_v5.sql",
  "contact_guard_v6.sql",
  "contact_guard_v7.sql",
  "contact_guard_v8.sql",
  "contact_guard_v9.sql",
  "contact_guard_v10.sql",
  "contact_guard_v11.sql",
  "contact_guard_v12.sql",
  "contact_guard_v13.sql",
  "contact_guard_v14.sql",
  "contact_guard_channels.sql",
  "booking_chat_history.sql",
  "booking_chat_catchup.sql",
  "live_rooms_closed.sql",
  "financial_records_retained.sql",
  "marketplace_chat_verification.sql",
  "job_heartbeats.sql",
  "sms_hook_limits.sql",
]) {
  // Suites written while live rooms were open run inside one transaction that first applies the closure's rollback,
  // so they keep proving the historical feature and the rollback file itself; all of it is rolled back afterwards.
  const reopen = LIVE_REOPENED.has(test);
  try {
    await db.exec((reopen ? `begin;\n${reopenLive}\n` : "") + read(`supabase/tests/${test}`));
    console.error(`${test}: did not report results`);
    failed = true;
    if (reopen) await db.exec("rollback");
  } catch (e) {
    if (reopen) await db.exec("rollback");
    const results = String(e.message)
      .replace(/^.*RESULTS:\s*/s, "")
      .split(/;\s*/)
      .filter(Boolean);
    const bad = results.filter((r) => !r.startsWith("ok"));
    console.log(`${test}: ${results.length - bad.length}/${results.length} ok`);
    for (const b of bad) console.log(`  ${b}`);
    if (!/ROLLED BACK/.test(e.message) || bad.length) failed = true;
  }
}

await db.close();
process.exit(failed ? 1 : 0);
