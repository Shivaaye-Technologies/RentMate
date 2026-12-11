import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { channelSendProblem, reviewCommentProblem, type ChannelMessage } from "./channelGuard";
import { CONTACT_MESSAGES, findContactInfo, type ContactKind } from "./contactGuard";
// @ts-expect-error -- plain JavaScript build script without type declarations
import { generate } from "../../../scripts/gen-contact-guard-channels-test.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

interface Cases {
  single: { block: { group: string; text: string; kind: ContactKind }[]; allow: string[] };
  split: {
    block: { group: string; prior: string[]; next: string; kind: ContactKind }[];
    allow: { prior: string[]; next: string }[];
  };
  strictPolicy: {
    refusedLegitimate: { surface: "review" | "live"; text: string; kind: ContactKind }[];
    nonStrictLeaks: { text: string; kind: ContactKind }[];
  };
}
const CASES = JSON.parse(read("apps/web/src/contactGuardChannelsCases.json")) as Cases;
const ME = "me";
const OTHER = "other";
const NOW = Date.parse("2026-12-12T10:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const own = (prior: string[]): ChannelMessage[] =>
  prior.map((body, i) => ({ sender_id: ME, body, created_at: ago(6 - i) }));

describe("contact guard on marketplace chat, reviews and live chat (migration 20261212090000)", () => {
  it("covers phone numbers, split numbers, WhatsApp requests and off-platform payments", () => {
    const groups = new Set(CASES.single.block.map((c) => c.group));
    for (const g of ["phone", "split-in-one", "whatsapp", "payment"]) expect(groups, g).toContain(g);
    const splitGroups = new Set(CASES.split.block.map((c) => c.group));
    for (const g of ["phone", "whatsapp", "payment"]) expect(splitGroups, g).toContain(g);
  });

  it.each(CASES.single.block)("refuses in chat, live chat and reviews: $text", ({ text, kind }) => {
    expect(findContactInfo(text)).toBe(kind);
    expect(channelSendProblem([], ME, text, NOW)).toBe(CONTACT_MESSAGES[kind]);
    expect(reviewCommentProblem(text)).toBe(CONTACT_MESSAGES[kind]);
  });

  it.each(CASES.single.allow)("accepts in chat, live chat and reviews: %s", (text) => {
    expect(channelSendProblem([], ME, text, NOW)).toBeNull();
    expect(reviewCommentProblem(text)).toBeNull();
  });

  it.each(CASES.split.block)("refuses a split detail: $prior + $next", ({ prior, next, kind }) => {
    // Every message on its own is fine: only the run reveals the contact detail.
    for (const m of [...prior, next]) expect(findContactInfo(m), m).toBeNull();
    expect(channelSendProblem(own(prior), ME, next, NOW)).toBe(CONTACT_MESSAGES[kind]);
    // A reply from someone else in between does not hide it (the database joins across it too).
    const withReply = [...own(prior), { sender_id: OTHER, body: "ok", created_at: ago(1) }];
    expect(channelSendProblem(withReply, ME, next, NOW)).toBe(CONTACT_MESSAGES[kind]);
    // Someone else's earlier messages are never joined with yours, and messages older than 15 minutes do not count.
    const theirs = prior.map((body, i) => ({ sender_id: OTHER, body, created_at: ago(6 - i) }));
    expect(channelSendProblem(theirs, ME, next, NOW)).toBeNull();
    const old = prior.map((body, i) => ({ sender_id: ME, body, created_at: ago(30 - i) }));
    expect(channelSendProblem(old, ME, next, NOW)).toBeNull();
  });

  it.each(CASES.split.allow)("accepts an ordinary run: $prior + $next", ({ prior, next }) => {
    expect(channelSendProblem(own(prior), ME, next, NOW)).toBeNull();
  });

  // Decision of 2026-12-12: reviews and live chat stay strict. These legitimate texts are still refused, and the
  // usernames below are why reviews did not move to non-strict checking (it lets them through).
  it.each(CASES.strictPolicy.refusedLegitimate)(
    "strict policy refuses on $surface: $text",
    ({ surface, text, kind }) => {
      expect(findContactInfo(text)).toBe(kind);
      const problem =
        surface === "review" ? reviewCommentProblem(text) : channelSendProblem([], ME, text, NOW);
      expect(problem).toBe(CONTACT_MESSAGES[kind]);
    },
  );

  it.each(CASES.strictPolicy.nonStrictLeaks)(
    "non-strict checking would let $text into a review",
    ({ text, kind }) => {
      expect(findContactInfo(text, false)).toBeNull();
      expect(reviewCommentProblem(text)).toBe(CONTACT_MESSAGES[kind]);
    },
  );

  it("the database suite runs exactly these cases (regenerate with scripts/gen-contact-guard-channels-test.mjs)", () => {
    expect(read("supabase/tests/contact_guard_channels.sql")).toBe(generate());
    expect(read("scripts/test-db.mjs")).toContain('"contact_guard_channels.sql"');
    expect(read("scripts/test-rollback.mjs")).toContain('"contact_guard_channels.sql"');
  });

  it("the migration only adds triggers that call the version 14 guard, and the rollback removes exactly those", () => {
    const sql = read("supabase/migrations/20261212090000_contact_guard_remaining_channels.sql");
    expect(sql).not.toMatch(/create or replace/i);
    expect([...sql.matchAll(/create function (private\.[a-z_]+)\(\)/g)].map((m) => m[1])).toEqual([
      "private.reject_channel_contact",
      "private.reject_channel_split_contact",
    ]);
    const triggers = [...sql.matchAll(/create trigger ([a-z_]+) before [a-z ]+ on (public\.[a-z_]+)/g)].map(
      (m) => `${m[1]} on ${m[2]}`,
    );
    expect(triggers.sort()).toEqual(
      [
        "reject_contact_info on public.conversation_messages",
        "reject_split_contact on public.conversation_messages",
        "reject_contact_info on public.reviews",
        "reject_contact_info on public.live_chat_messages",
        "reject_split_contact on public.live_chat_messages",
      ].sort(),
    );
    for (const f of ["contact_info", "contact_info_joined", "contact_split_tail", "contact_message"]) {
      expect(sql).toContain(`private.${f}(`);
    }
    const rollback = read("docs/rollback/20261212_contact_guard_remaining_channels.rollback.sql");
    const dropped = [...rollback.matchAll(/^drop trigger ([a-z_]+) on (public\.[a-z_]+);$/gm)].map(
      (m) => `${m[1]} on ${m[2]}`,
    );
    expect(dropped.sort()).toEqual(triggers.sort());
    expect(
      [...rollback.matchAll(/^drop function (private\.[a-z_]+)\(\);$/gm)].map((m) => m[1]).sort(),
    ).toEqual(["private.reject_channel_contact", "private.reject_channel_split_contact"]);
    // Only the two new functions and the five triggers: no guard function is touched or re-created.
    const statements = rollback.replace(/--.*$/gm, "");
    expect(statements).not.toMatch(/\bcreate\b|private\.contact_/i);
  });
});
