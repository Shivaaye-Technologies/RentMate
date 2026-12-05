import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";

// Runs scripts/rollback/delete-migration-history.sql, the checked history-row delete the rollback runbook uses, against
// a scratch migration table. psql substitutes :'migrations'; here the same literal is substituted by hand.
// scripts/test-db-postgres.sh runs the same file through real psql with --single-transaction.
const helper = readFileSync(
  join(__dirname, "..", "..", "..", "scripts", "rollback", "delete-migration-history.sql"),
  "utf8",
);
const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
// psql meta-commands (\set ON_ERROR_STOP on) are psql's, not SQL; scripts/test-db-postgres.sh covers them with real psql.
const sqlOnly = (migrations: string) =>
  helper
    .split("\n")
    .filter((line) => !line.startsWith("\\"))
    .join("\n")
    .replace(":'migrations'", quote(migrations));

const V8 = "20261204120000_contact_guard_v8_whole_sentence";
const V7 = "20261203230000_contact_guard_v7";
const P5 = "20261201100000_booking_meeting_place";
const P6 = "20261201110000_meeting_place_coordinate_retention";
const ALIAS = "20261128120000_contact_guard_v2";

let db: PGlite;
const rows = async () =>
  (
    await db.query<{ name: string }>(
      "select name from supabase_migrations.schema_migrations order by version",
    )
  ).rows.map((r) => r.name);

// Runs the helper in one transaction together with a stand-in for a rollback script, as the runbook does.
async function rollback(migrations: string) {
  await db.exec("begin; create table rolled_back_marker(x int);");
  try {
    await db.exec(sqlOnly(migrations));
    await db.exec("commit");
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const markerExists = async () =>
  (await db.query<{ t: boolean }>("select to_regclass('rolled_back_marker') is not null as t")).rows[0].t;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create schema supabase_migrations;
    create table supabase_migrations.schema_migrations (version text primary key, name text, statements text[]);
    insert into supabase_migrations.schema_migrations (version, name) values
      ('20261128191534', '${ALIAS}'),
      ('20261201100000', '${P5}'),
      ('20261201110000', '${P6}'),
      ('20261203230000', '${V7}'),
      ('20261204120000', '${V8}');`);
});

describe("checked migration-history delete", () => {
  it("deletes exactly the named newest row and keeps the rollback", async () => {
    await rollback(V8);
    expect(await rows()).toEqual([ALIAS, P5, P6, V7]);
    expect(await markerExists()).toBe(true);
  });

  it("deletes both rows of the combined 5/6 script when they are newest", async () => {
    await db.exec(`delete from supabase_migrations.schema_migrations where version > '20261201110000'`);
    await rollback(`${P6},${P5}`);
    expect(await rows()).toEqual([ALIAS]);
  });

  const failures: [string, string, RegExp][] = [
    // The version exists under another name: refused as a ledger mismatch before anything is deleted.
    ["a missing row", "20261204120000_contact_guard_v9", /is recorded as row 20261204120000 .* another name/],
    [
      "a missing version",
      "20261204130000_contact_guard_v9",
      /is newer than|expected to delete .* but matched \{\}/,
    ],
    [
      "a row recorded under another version",
      "20261204999999_contact_guard_v8_whole_sentence",
      /recorded more than once/,
    ],
    ["a row recorded under another name", "20261204120000_contact_guard_v8", /is recorded as row/],
    ["one present and one missing row", `${V8},20261204130000_missing`, /expected to delete .* but matched/],
    [
      "an out-of-order rollback",
      V7,
      /is newer than 20261203230000; only the newest rows can be deleted, newest first/,
    ],
    ["only one of the 5/6 rows", P5, /is newer than/],
    ["a list that skips a row (v8 and 5, leaving v7 and 6)", `${V8},${P5}`, /is newer than 20261201100000/],
    ["a duplicated list entry that still skips rows", `${V8},${V8},${P6}`, /is newer than/],
    ["the alias row", `20261128191534_contact_guard_v2`, /refusing to delete a protected row/],
    ["the staging-only row", "20261128191440_no_show", /refusing to delete a protected row/],
    ["an empty list", "", /no migrations named/],
    ["a malformed name", "v8", /is not a list of <14-digit version>_<name>/],
  ];
  it("fails when the migration is also recorded under another version or its bare name", async () => {
    for (const extra of [
      `('20261130000000', '${V8}')`,
      `('20261130000001', 'contact_guard_v8_whole_sentence')`,
    ]) {
      await db.exec(`insert into supabase_migrations.schema_migrations (version, name) values ${extra}`);
      const before = await rows();
      await expect(rollback(V8)).rejects.toThrow(/is recorded more than once/);
      expect(await rows()).toEqual(before);
      await db.exec(`delete from supabase_migrations.schema_migrations where version like '2026113000000%'`);
    }
  });

  it("fails when a duplicate is written with .sql, in another case, with spaces or with no name (sixth review)", async () => {
    for (const extra of [
      `('20261130000000', '${V8}.sql')`,
      `('20261130000001', 'Contact_Guard_V8_Whole_Sentence')`,
      `('20261130000002', ' 20261204120000_CONTACT_GUARD_V8_WHOLE_SENTENCE.SQL ')`,
      `('20261130000003', 'contact_guard_v8_whole_sentence.sql')`,
    ]) {
      await db.exec(`insert into supabase_migrations.schema_migrations (version, name) values ${extra}`);
      const before = await rows();
      await expect(rollback(V8), extra).rejects.toThrow(/is recorded more than once/);
      expect(await rows()).toEqual(before);
      expect(await markerExists()).toBe(false);
      await db.exec(`delete from supabase_migrations.schema_migrations where version like '2026113000000%'`);
    }
  });

  it("fails when the named version has no name or an empty name, and when a nameless row is newer", async () => {
    for (const name of ["null", "''"]) {
      await db.exec(
        `update supabase_migrations.schema_migrations set name = ${name} where version = '20261204120000'`,
      );
      await expect(rollback(V8)).rejects.toThrow(/is recorded as row 20261204120000 <no name>/);
      await db.exec(
        `update supabase_migrations.schema_migrations set name = '${V8}' where version = '20261204120000'`,
      );
    }
    await db.exec(
      `insert into supabase_migrations.schema_migrations (version, name) values ('20261205000000', null)`,
    );
    await expect(rollback(V8)).rejects.toThrow(/row 20261205000000 {2}is newer than/);
    expect(await markerExists()).toBe(false);
  });

  it("refuses to run outside one transaction", async () => {
    // Each statement on its own, as psql runs a file without --single-transaction.
    const statements = sqlOnly(V8).split(/;\s*\n(?=select|do|lock)/);
    await expect(
      (async () => {
        for (const st of statements) await db.exec(st);
      })(),
    ).rejects.toThrow(/run this inside one transaction/);
    expect(await rows()).toEqual([ALIAS, P5, P6, V7, V8]);
  });

  for (const [what, migrations, error] of failures) {
    it(`fails loudly on ${what} and rolls back the whole transaction`, async () => {
      const before = await rows();
      await expect(rollback(migrations)).rejects.toThrow(error);
      expect(await rows()).toEqual(before);
      expect(await markerExists()).toBe(false);
    });
  }
});

describe("scripts/rollback/run-rollback.sh preflight (sixth review)", () => {
  const root = join(__dirname, "..", "..", "..");
  const run = (...args: string[]) =>
    spawnSync("bash", [join(root, "scripts", "rollback", "run-rollback.sh"), ...args], {
      cwd: root,
      encoding: "utf8",
    });

  it("accepts every rollback script in docs/rollback without touching a database", () => {
    const files = readdirSync(join(root, "docs", "rollback")).filter((f) => f.endsWith(".rollback.sql"));
    expect(files.length).toBeGreaterThanOrEqual(40);
    for (const f of files) expect(run("--check", `docs/rollback/${f}`).status, f).toBe(0);
  });

  it("refuses extra transaction control, psql meta-commands and malformed migration lists before connecting", () => {
    const dir = mkdtempSync(join(tmpdir(), "rb-"));
    const base = readFileSync(
      join(root, "docs", "rollback", "20261205_contact_guard_v10.rollback.sql"),
      "utf8",
    );
    for (const [name, text] of [
      ["extra-commit", `${base}\nbegin;\ncommit;\n`],
      ["inner-rollback", base.replace("\ncommit;\n", "\nrollback;\ncommit;\n")],
      ["savepoint", base.replace("begin;\n", "begin;\nsavepoint s;\n")],
      ["meta", `\\set ON_ERROR_STOP off\n${base}`],
    ]) {
      const file = join(dir, `${name}.rollback.sql`);
      writeFileSync(file, text);
      const r = run("--check", file);
      expect(r.status, name).toBe(2);
    }
    expect(run("docs/rollback/20261205_contact_guard_v10.rollback.sql", "v10").status).toBe(2);
    expect(run("docs/rollback/20261205_contact_guard_v10.rollback.sql", "20261205180000_x.sql").status).toBe(
      2,
    );
  });
});
