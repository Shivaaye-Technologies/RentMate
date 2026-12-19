import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..", "..");
const doc = readFileSync(join(root, "docs", "DEPLOYMENT_MIGRATION_ORDER.md"), "utf8");
const rbDir = join(root, "docs", "rollback");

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

  it("every rollback inventory row has exactly the header's cells (eighth review: no dropped warning)", () => {
    const inv = doc.slice(
      doc.indexOf("<!-- rollback-inventory:start -->"),
      doc.indexOf("<!-- rollback-inventory:end -->"),
    );
    const rows = inv.split("\n").filter((l) => l.startsWith("|"));
    const cells = (l: string) => l.split("|").length - 2;
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) expect(cells(r), r.slice(0, 80)).toBe(cells(rows[0]));
    expect(inv).toMatch(/\| 5 +\|[^\n]*\*\*Destroys data\*\*/);
  });

  it("orders rollbacks newest first and stops at migration 8, which has no script", () => {
    const order = doc.slice(doc.indexOf("### Order"), doc.indexOf("### Transactions"));
    expect(order).toMatch(/c6b169b/);
    const listed = order
      .slice(order.indexOf("<!-- rollback-order:start -->"), order.indexOf("<!-- rollback-order:end -->"))
      .replace("<!-- rollback-order:start -->", "")
      .split(",")
      .map((n) => Number(n.trim()));
    // Inventory rows by number: which have a script.
    const rowsByNumber = new Map(
      doc
        .split("\n")
        .filter((l) => /^\| *\d+ *\| `\d{14}_/.test(l))
        .map((l) => l.split("|").map((c) => c.trim()))
        .map((c) => [Number(c[1]), c[3] !== "none"] as const),
    );
    const newest = Math.max(...rowsByNumber.keys());
    const firstWithout = [...rowsByNumber.keys()].sort((a, b) => b - a).find((n) => !rowsByNumber.get(n));
    expect(firstWithout).toBe(8);
    // Exactly newest..9, descending, every one with a script, nothing at or below the stop.
    const expected = Array.from({ length: newest - firstWithout! }, (_, i) => newest - i);
    expect(listed).toEqual(expected);
    for (const n of listed) expect(rowsByNumber.get(n), `row ${n} has a script`).toBe(true);
    expect(order).not.toMatch(/\b9, 7\b|then 6 and 5|6 and 5 together/);
    expect(order).toMatch(/\*\*Stop at 8\.\*\*/);
    expect(order).toMatch(/not rollback\s+steps in this process/);
    const tx = doc.slice(doc.indexOf("### Transactions"), doc.indexOf("## Deployment order"));
    expect(tx).toMatch(/Never delete\*\* the alias row `20261128191534`/);
    expect(tx).toMatch(/\*\*The script of 5 and 6 is not a step of this process\*\*/);
  });

  it("row 5 lists every column, constraint and table the meeting-place rollback drops", () => {
    const sql = readFileSync(join(rbDir, "20261201_booking_meeting_place.rollback.sql"), "utf8");
    const columns = [...sql.matchAll(/drop column (\w+)/g)].map((m) => m[1]);
    const tables = [...sql.matchAll(/drop table if exists public\.(\w+)/g)].map((m) => m[1]);
    const bookingConstraints = [...sql.matchAll(/^\s+drop constraint (bookings_\w+)/gm)].map((m) => m[1]);
    expect(columns.length).toBe(10);
    expect(tables.sort()).toEqual(["booking_place_events", "booking_place_proposals"]);
    expect(bookingConstraints).toEqual(["bookings_meeting_place_shape"]);
    // The rollback inventory's row 5; its Notes column is the sixth cell (eighth review: the row had a stray seventh).
    const inventory = doc.slice(
      doc.indexOf("<!-- rollback-inventory:start -->"),
      doc.indexOf("<!-- rollback-inventory:end -->"),
    );
    const row5 = inventory.split("\n").find((l) => l.startsWith("| 5 "))!;
    const notes = row5.split("|")[6];
    const documented = [...notes.matchAll(/`(meeting_\w+)`/g)]
      .map((m) => m[1])
      .filter((c) => c !== "meeting_point");
    expect(documented.sort()).toEqual([...columns].sort());
    expect(notes).toMatch(/ten columns/);
    for (const t of [...tables, ...bookingConstraints]) expect(notes).toContain(`\`${t}\``);
    expect(notes).toMatch(/Destroys data/);
    expect(notes).toMatch(/one\s+transaction/);
    // The refusals really are constraint re-adds after the drops.
    expect(sql.lastIndexOf("add constraint")).toBeGreaterThan(sql.indexOf("drop column"));
  });

  it("every documented history delete goes through the checked helper", () => {
    const tx = doc.slice(doc.indexOf("### Transactions"), doc.indexOf("## Deployment order"));
    expect(tx).not.toMatch(/delete from supabase_migrations/);
    const all = [...tx.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
    // The preferred wrapper (sixth review): a dry run first, then the run; it calls the checked helper itself.
    const wrapper = all.filter((b) => b.includes("scripts/rollback/run-rollback.sh"));
    expect(wrapper).toHaveLength(1);
    expect(wrapper[0]).toMatch(/run-rollback\.sh --dry-run \\\n\s+docs\/rollback\/<script> <version>_<name>/);
    expect(readFileSync(join(root, "scripts", "rollback", "run-rollback.sh"), "utf8")).toContain(
      "scripts/rollback/delete-migration-history.sql",
    );
    const blocks = all.filter((b) => !b.includes("scripts/rollback/run-rollback.sh"));
    expect(blocks.length).toBe(2);
    for (const b of blocks) {
      expect(b).toMatch(
        /-v ON_ERROR_STOP=1 --single-transaction \\\n\s+(-v migrations=<version>_<name> \\\n\s+)?/,
      );
      expect(b).toMatch(/-f scripts\/rollback\/delete-migration-history\.sql/);
    }
    // Same transaction as the script when the script has no begin/commit.
    expect(blocks[0]).toMatch(
      /-f docs\/rollback\/<script> -f scripts\/rollback\/delete-migration-history\.sql/,
    );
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
