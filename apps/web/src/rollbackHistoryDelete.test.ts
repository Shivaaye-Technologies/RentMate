import { readFileSync } from "node:fs";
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
    await db.exec(helper.replace(":'migrations'", quote(migrations)));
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
    ["a missing row", "20261204120000_contact_guard_v9", /expected to delete .* but matched \{\}/],
    [
      "a row recorded under another version",
      "20261204999999_contact_guard_v8_whole_sentence",
      /matched \{\}/,
    ],
    ["a row recorded under another name", "20261204120000_contact_guard_v8", /matched \{\}/],
    ["one present and one missing row", `${V8},20261204130000_missing`, /expected to delete .* but matched/],
    ["an out-of-order rollback", V7, /is newer than 20261203230000; roll back newest first/],
    ["only one of the 5/6 rows", P5, /is newer than/],
    ["the alias row", `20261128191534_contact_guard_v2`, /refusing to delete a protected row/],
    ["the staging-only row", "20261128191440_no_show", /refusing to delete a protected row/],
    ["an empty list", "", /no migrations named/],
    ["a malformed name", "v8", /is not a list of <14-digit version>_<name>/],
  ];
  for (const [what, migrations, error] of failures) {
    it(`fails loudly on ${what} and rolls back the whole transaction`, async () => {
      const before = await rows();
      await expect(rollback(migrations)).rejects.toThrow(error);
      expect(await rows()).toEqual(before);
      expect(await markerExists()).toBe(false);
    });
  }
});
