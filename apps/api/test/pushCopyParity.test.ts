// Detects drift between the separate places that define push notification categories, kinds and copy.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SAFE_COPY } from "../src/push/expoSender.js";
import {
  buildSafePushPayload,
  DEFAULT_PUSH_PREFERENCES,
  PUSH_CATEGORIES,
  PUSH_EVENT_KINDS,
} from "../src/push/payload.js";

const repo = (path: string) => readFileSync(join(__dirname, "../../..", path), "utf8");
const sorted = (values: Iterable<string>) => [...values].sort();

/** Every (category, body, path) the event builder can produce. */
function builderCopy(): string[] {
  return sorted(
    new Set(
      PUSH_EVENT_KINDS.map((kind) => {
        const p = buildSafePushPayload({ id: "parity-check", recipientId: "u1", kind });
        return `${p.category} | ${p.body} | ${p.path}`;
      }),
    ),
  );
}

/** Every (category, body, path) the Expo sender accepts. */
function senderCopy(): string[] {
  return sorted(
    Object.entries(SAFE_COPY).flatMap(([category, { bodies, path }]) =>
      bodies.map((body) => `${category} | ${body} | ${path}`),
    ),
  );
}

describe("push copy parity", () => {
  it("allows exactly the copy the event builder produces (no extra or missing entries)", () => {
    expect(senderCopy()).toEqual(builderCopy());
  });

  it("uses the same categories in the sender allowlist and the preference model", () => {
    expect(sorted(Object.keys(SAFE_COPY))).toEqual(sorted(PUSH_CATEGORIES));
  });

  it("matches the event kinds the outbox migration accepts, in both lists", () => {
    const sql = repo("supabase/migrations/20261201140000_push_transactional_outbox.sql");
    const tableCheck = sql.match(/CHECK \(event_kind IN \(([\s\S]*?)\)\)/)?.[1] ?? "";
    const enqueueCheck = sql.match(/p_event_kind NOT IN \(([\s\S]*?)\)/)?.[1] ?? "";
    const kinds = (list: string) => sorted(list.match(/'[a-z_]+'/g)?.map((k) => k.slice(1, -1)) ?? []);

    expect(kinds(tableCheck)).toEqual(sorted(PUSH_EVENT_KINDS));
    expect(kinds(enqueueCheck)).toEqual(sorted(PUSH_EVENT_KINDS));
  });

  it("matches the web settings categories and defaults (nearby off)", () => {
    const inbox = repo("apps/web/src/inbox.ts");
    const block = inbox.match(/DEFAULT_PREFS[^=]*=\s*\{([\s\S]*?)\};/)?.[1] ?? "";
    const web = Object.fromEntries(
      [...block.matchAll(/^\s*([a-z_]+):\s*(true|false),?\s*$/gm)].map((m) => [m[1], m[2] === "true"]),
    );

    expect(web).toEqual({ ...DEFAULT_PUSH_PREFERENCES });
    expect(web.nearby).toBe(false);
  });

  it("uses approved copy for the web service worker's default notification body", () => {
    const sw = repo("apps/web/public/sw.js");
    const fallback = sw.match(/payload\.body\.slice\(0, 180\) : "([^"]+)"/)?.[1];

    expect(fallback).toBeDefined();
    expect(senderCopy().some((entry) => entry.split(" | ")[1] === fallback)).toBe(true);
  });
});
