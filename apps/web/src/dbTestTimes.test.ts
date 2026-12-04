import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Booking times in the database tests must not depend on the time of day the tests run. A start built from the UTC
// hour ("date_trunc('hour', now()) + 3 days") crossed midnight in Asia/Kolkata for runs between 18:00 and 18:59 UTC,
// and the companion's availability (in Asia/Kolkata) cannot span two days, so ten suites failed for one hour a day
// (fifth review, L4). Tests build starts from the Asia/Kolkata calendar day plus a fixed hour instead; the booking rules
// themselves are unchanged.
const root = join(__dirname, "..", "..", "..");
const files = [
  ...readdirSync(join(root, "supabase", "tests")).map((f) => join("supabase", "tests", f)),
  ...readdirSync(join(root, "scripts"))
    .filter((f) => /\.(sh|mjs)$/.test(f))
    .map((f) => join("scripts", f)),
];

describe("database test booking times", () => {
  it("never start a booking from the current UTC hour", () => {
    const offenders = files.filter((f) =>
      /date_trunc\('hour', *now\(\)\)/.test(readFileSync(join(root, f), "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("the contact suites book at noon Asia/Kolkata on a later day", () => {
    for (const v of [4, 5, 6, 7, 8, 9]) {
      const sql = readFileSync(join(root, "supabase", "tests", `contact_guard_v${v}.template.sql`), "utf8");
      expect(sql, `v${v}`).toMatch(
        /\(date_trunc\('day', now\(\) at time zone 'Asia\/Kolkata'\) \+ interval '\d+ days 12 hours'\) at time zone 'Asia\/Kolkata'/,
      );
    }
  });
});
