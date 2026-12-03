import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..", "..");
const doc = readFileSync(join(root, "docs", "DEPLOYMENT_MIGRATION_ORDER.md"), "utf8");

describe("deployment and migration order document", () => {
  it("lists every migration staging is still missing, in file order", () => {
    const pending = readdirSync(join(root, "supabase", "migrations"))
      .filter((f) => f.endsWith(".sql") && f >= "20261129170000")
      .map((f) => f.replace(/\.sql$/, ""))
      // contact_guard_v2 is already on staging under its old name (the alias) and must never be re-applied.
      .filter((f) => f !== "20261129180000_contact_guard_v2")
      .sort();
    // Order is checked in the migration tables, after the prose that names some of them.
    const tables = doc.slice(doc.search(/\|\s*#\s*\|\s*Migration/));
    const positions = pending.map((m) => tables.indexOf(`\`${m}\``));
    for (const [i, m] of pending.entries()) expect(positions[i], m).toBeGreaterThan(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("states the hard rule and the prerequisites", () => {
    expect(doc).toMatch(/`20261203160000_booking_messages_page` must be applied before deploying either app/);
    expect(doc).toContain("20261128120000_contact_guard_v2");
    expect(doc).toMatch(/Never re-apply it/);
    expect(doc).toContain("STAGING_MIGRATION_LEDGER.md");
    expect(doc).toContain("admin_ledger_reconciliation()");
  });

  it("every migration from this branch has a rollback script", () => {
    for (const m of [
      "20261203_my_verification_progress",
      "20261203_contact_guard_v4",
      "20261203_booking_messages_page",
      "20261203_contact_guard_v4_serialize",
      "20261203_contact_guard_v5",
      "20261203_booking_messages_after",
    ])
      expect(readdirSync(join(root, "docs", "rollback"))).toContain(`${m}.rollback.sql`);
  });
});
