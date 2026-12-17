import { describe, expect, it } from "vitest";
import {
  categoryAllowedFor,
  explainProblems,
  fromMinutes,
  scheduleProblem,
  toMinutes,
  validateCreator,
} from "./liveText";

// The creator studio was removed with live streaming (task 1b); these text rules stay (the admin console uses
// liveText, and the no-adult-categories rule must keep holding).
describe("creator rules", () => {
  it("validates applications like the database", () => {
    expect(validateCreator({ stageName: "A", bio: "", countryCode: "", categories: [] })).toEqual({
      stageName: "Use 2 to 40 characters.",
      countryCode: "Choose your country.",
      categories: "Choose at least one category.",
    });
    expect(validateCreator({ stageName: "Riya", bio: "", countryCode: "IN", categories: ["talk"] })).toEqual(
      {},
    );
  });

  it("never offers adult categories in any country", () => {
    for (const country of ["IN", "US", "GB", "DE", ""]) {
      expect(categoryAllowedFor(country, true)).toBe(false);
      expect(categoryAllowedFor(country, false)).toBe(true);
    }
  });

  it("explains what's missing before going live", () => {
    expect(
      explainProblems([
        "identity_not_verified",
        "participant_consent_missing:a",
        "participant_consent_missing:b",
      ]),
    ).toEqual([
      "Complete identity verification.",
      "Every co-performer must record their own consent for this stream.",
    ]);
    expect(explainProblems(["something_new"])).toEqual(["This isn't allowed right now."]);
  });

  it("handles times and schedules", () => {
    expect(toMinutes("18:30")).toBe(1110);
    expect(toMinutes("24:00")).toBe(1440);
    expect(toMinutes("25:00")).toBeNull();
    expect(fromMinutes(1110)).toBe("18:30");
    expect(scheduleProblem("2020-01-01T10:00", Date.parse("2026-11-01T00:00:00Z"))).toMatch(/future/);
    expect(scheduleProblem("", 0)).toBeNull();
  });
});
