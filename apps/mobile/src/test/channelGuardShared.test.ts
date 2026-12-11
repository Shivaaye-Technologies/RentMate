import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { channelSendProblem, reviewCommentProblem } from "../lib/channelGuard";
import { CONTACT_MESSAGES, type ContactKind } from "../lib/shared";

const cases = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../web/src/contactGuardChannelsCases.json"),
    "utf8",
  ),
) as {
  single: { block: { text: string; kind: ContactKind }[]; allow: string[] };
  split: {
    block: { prior: string[]; next: string; kind: ContactKind }[];
    allow: { prior: string[]; next: string }[];
  };
  strictPolicy: {
    refusedLegitimate: { surface: "review" | "live"; text: string; kind: ContactKind }[];
    nonStrictLeaks: { text: string; kind: ContactKind }[];
  };
};
const NOW = Date.parse("2026-12-12T10:00:00Z");
const own = (prior: string[]) =>
  prior.map((body, i) => ({
    sender_id: "me",
    body,
    created_at: new Date(NOW - (6 - i) * 60_000).toISOString(),
  }));

describe("Android live chat uses the website's channel check (same cases as the database)", () => {
  it("refuses phone numbers, split numbers, WhatsApp requests and off-platform payments", () => {
    for (const { text, kind } of cases.single.block) {
      expect(channelSendProblem([], "me", text, NOW), text).toBe(CONTACT_MESSAGES[kind]);
      expect(reviewCommentProblem(text), text).toBe(CONTACT_MESSAGES[kind]);
    }
    for (const { prior, next, kind } of cases.split.block) {
      expect(channelSendProblem(own(prior), "me", next, NOW), next).toBe(CONTACT_MESSAGES[kind]);
    }
  });

  it("keeps the strict policy for reviews and live chat (decision of 2026-12-12)", () => {
    for (const { surface, text, kind } of [
      ...cases.strictPolicy.refusedLegitimate,
      ...cases.strictPolicy.nonStrictLeaks.map((c) => ({ ...c, surface: "review" as const })),
    ]) {
      const problem =
        surface === "review" ? reviewCommentProblem(text) : channelSendProblem([], "me", text, NOW);
      expect(problem, text).toBe(CONTACT_MESSAGES[kind]);
    }
  });

  it("accepts ordinary messages", () => {
    for (const text of cases.single.allow) expect(channelSendProblem([], "me", text, NOW), text).toBeNull();
    for (const { prior, next } of cases.split.allow) {
      expect(channelSendProblem(own(prior), "me", next, NOW), next).toBeNull();
    }
  });
});
