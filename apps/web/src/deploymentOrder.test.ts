import { createHash } from "node:crypto";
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

  it("prohibits unverified db push, requires one transaction per migration, and orders rollbacks", () => {
    expect(doc).toMatch(/`supabase db push` is prohibited against staging/);
    expect(doc).toMatch(/--single-transaction/);
    expect(doc).toMatch(/20261130100000_disable_demo_mode\.sql` contains its own `begin;`/);
    expect(doc).toMatch(/Roll back \*\*the apps first, then the database\*\*/);
    const rb = doc.slice(doc.indexOf("**Migrations, newest first**"));
    const order = [
      "20261203200000_contact_guard_v6_attached_exemption",
      "20261203190000_booking_messages_after",
      "20261203180000_contact_guard_v5_context",
      "20261203170000_contact_guard_v4_serialize",
      "20261203160000_booking_messages_page",
      "20261203150000_contact_guard_v4_conversation",
      "20261203140000_my_verification_progress",
    ].map((m) => rb.indexOf(m));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("the staging ledger comes from staging's own history and records the contact_guard_v2 alias", () => {
    const ledger = readFileSync(join(root, "docs", "STAGING_MIGRATION_LEDGER.md"), "utf8");
    const ev = JSON.parse(
      readFileSync(
        join(root, "docs", "reviews", "evidence", "staging-schema-migrations-2026-12-03.json"),
        "utf8",
      ),
    ) as { source: string; rows: { version: string; name: string; md5NoWhitespace: string }[] };
    expect(ev.source).toContain("wgoscvlghavqepaojeao");
    expect(ev.source).not.toContain("hguaridlbtszqeyplhpm");
    const alias = ev.rows.find((r) => r.name === "20261128120000_contact_guard_v2");
    expect(alias?.version).toBe("20261128191534");
    expect(ledger).toContain("20261129180000_contact_guard_v2.sql");
    // Every staging row named after a repository file still has that file's exact content (append-only).
    const md5 = (t: string) => createHash("md5").update(t.replace(/\s+/g, "")).digest("hex");
    const files = new Set(readdirSync(join(root, "supabase", "migrations")));
    let matched = 0;
    for (const r of ev.rows) {
      if (!files.has(`${r.name}.sql`)) continue;
      expect(md5(readFileSync(join(root, "supabase", "migrations", `${r.name}.sql`), "utf8")), r.name).toBe(
        r.md5NoWhitespace,
      );
      matched += 1;
    }
    expect(matched).toBe(45);
    expect(alias?.md5NoWhitespace).toBe(
      md5(readFileSync(join(root, "supabase", "migrations", "20261129180000_contact_guard_v2.sql"), "utf8")),
    );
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
