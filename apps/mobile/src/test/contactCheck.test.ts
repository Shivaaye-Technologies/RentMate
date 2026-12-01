// Regression (Round 5.1): the profile editor explains a contact detail before saving and names the field.
import { describe, expect, it } from "vitest";
import { basicsContactProblem, detailsContactProblem, saveErrorMessage, textsIn } from "../lib/contactCheck";
import { CONTACT_MESSAGES } from "../lib/shared";

describe("profile contact checks", () => {
  it("names the field that holds the contact detail", () => {
    expect(basicsContactProblem({ display_name: "Asha", bio: "abc at gmail dot com" })).toBe(
      `About you: ${CONTACT_MESSAGES.email}`,
    );
    expect(
      basicsContactProblem({ display_name: "Asha", bio: "Sorry about the no-show, I love chai" }),
    ).toBeNull();
  });

  it("lets job titles name employers but checks prompts and places", () => {
    expect(detailsContactProblem({ job: "Designer at PhonePe" })).toBeNull();
    expect(detailsContactProblem({ job: "DM @asha_pm" })).toBe(`Job: ${CONTACT_MESSAGES.handle}`);
    expect(detailsContactProblem({ favourite_places: ["Lodhi Garden", "example dot com"] })).toBe(
      `Favourite places: ${CONTACT_MESSAGES.link}`,
    );
    expect(
      detailsContactProblem({ prompts: [{ question: "Best way to reach me", answer: "मेरा ९८७६५४३२१०" }] }),
    ).toBe(`Prompts: ${CONTACT_MESSAGES.phone}`);
    expect(textsIn([{ q: "a", a: ["b", { c: "d" }] }, 3])).toEqual(["a", "b", "d"]);
  });

  it("shows the database's own message for a contact refusal", () => {
    expect(saveErrorMessage({ code: "23514", details: "contact:app" }, "Could not save.")).toBe(
      CONTACT_MESSAGES.app,
    );
    expect(saveErrorMessage({ code: "08006" }, "Could not save.")).toBe("Could not save.");
  });
});
