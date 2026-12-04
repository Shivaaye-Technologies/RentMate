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

  it("prohibits unverified db push and requires one transaction per migration", () => {
    expect(doc).toMatch(/`supabase db push` is prohibited against staging/);
    expect(doc).toMatch(/--single-transaction/);
    expect(doc).toMatch(/20261130100000_disable_demo_mode\.sql` contains its own `begin;`/);
    expect(doc).toMatch(/\*\*Apps first\.\*\*/);
  });

  it("the rollback inventory matches the migration and rollback files exactly", () => {
    const migDir = join(root, "supabase", "migrations");
    const rbDir = join(root, "docs", "rollback");
    const baseline = readdirSync(migDir)
      .filter((f) => f.endsWith(".sql") && f >= "20261129170000")
      .map((f) => f.replace(/\.sql$/, ""))
      .sort();
    // Which rollback file covers which migration: the migrations named on the script's first line.
    const covers = new Map<string, string[]>();
    const scripts = readdirSync(rbDir).filter((f) => f.endsWith(".rollback.sql"));
    for (const f of scripts) {
      const first = readFileSync(join(rbDir, f), "utf8").split("\n")[0];
      for (const m of first.matchAll(/(\d{14}_[a-z0-9_]+)\.sql/g))
        covers.set(m[1], [...(covers.get(m[1]) ?? []), f]);
    }
    const hasOwnTx = (f: string) => {
      const sql = readFileSync(join(rbDir, f), "utf8");
      return /^begin;$/m.test(sql) && /^commit;$/m.test(sql);
    };
    const section = doc.slice(
      doc.indexOf("<!-- rollback-inventory:start -->"),
      doc.indexOf("<!-- rollback-inventory:end -->"),
    );
    const rows = section
      .split("\n")
      .filter((l) => /^\| *(\d+|-) *\| `\d{14}_/.test(l))
      .map((l) => l.split("|").map((c) => c.trim()));
    const byMigration = new Map(rows.map((r) => [r[2].replace(/`/g, ""), r]));
    // Exactly one row per migration from the staging baseline, and nothing else.
    expect(rows.map((r) => r[2].replace(/`/g, "")).sort()).toEqual(baseline);
    const rehearsal = readFileSync(join(root, "scripts", "test-rollback.mjs"), "utf8");
    const withoutScript: string[] = [];
    for (const m of baseline) {
      const [, , , script, tx] = byMigration.get(m)!;
      const actual = covers.get(m) ?? [];
      expect(actual.length, m).toBeLessThanOrEqual(1);
      if (actual.length === 0) {
        expect(script, m).toBe("none");
        expect(tx, m).toBe("-");
        withoutScript.push(m);
      } else {
        expect(script.replace(/`/g, ""), m).toBe(actual[0]);
        expect(tx, m).toBe(hasOwnTx(actual[0]) ? "own begin/commit" : "none");
        expect(rehearsal, m).toContain(`docs/rollback/${actual[0]}`);
      }
    }
    // The documented gaps, so a new migration without a script cannot slip in unnoticed.
    expect(withoutScript).toEqual([
      "20261129170000_scoped_profile_creation",
      "20261129180000_contact_guard_v2",
      "20261130100000_disable_demo_mode",
      "20261130110000_push_device_registry",
      "20261130120000_push_device_account_switch",
      "20261202100000_contact_guard_v3_false_positives",
    ]);
    // Every rollback script from the baseline on is listed.
    const listed = new Set(rows.map((r) => r[3].replace(/`/g, "")));
    for (const f of scripts.filter((f) => f >= "20261129")) expect(listed.has(f), f).toBe(true);
    // The single-statement exception is documented and still true.
    const single = readFileSync(join(rbDir, "20261203_my_verification_progress.rollback.sql"), "utf8")
      .split("\n")
      .filter((l) => l.trim() && !l.startsWith("--"));
    expect(single).toEqual(["drop function if exists public.my_verification_progress();"]);
    expect(byMigration.get("20261203140000_my_verification_progress")![6]).toMatch(/Single statement/);
    expect(doc).toMatch(/Five migrations from the staging baseline have no rollback script/);
    expect(doc).not.toMatch(/uses their own scripts in the same way/);
  });

  it("orders rollbacks newest first, apps first where required", () => {
    const order = doc.slice(doc.indexOf("### Order"), doc.indexOf("### Transactions"));
    expect(order).toMatch(
      /23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 7, then 6 and 5 together/,
    );
    expect(order).toMatch(/c6b169b/);
    const tx = doc.slice(doc.indexOf("### Transactions"));
    expect(tx).toMatch(/Never delete\*\* the alias row `20261128191534`/);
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
