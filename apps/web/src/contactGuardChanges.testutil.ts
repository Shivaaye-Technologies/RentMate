import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ContactKind } from "./contactGuard";

// Decisions that a later contact-guard version changed on purpose, read by the older version tests so every change is
// explicit and listed in one place (docs/reviews/evidence/eighth-review-remediation-corpus.json, "changed_by_v12").
const eighth = JSON.parse(
  readFileSync(
    join(__dirname, "..", "..", "..", "docs", "reviews", "evidence", "eighth-review-remediation-corpus.json"),
    "utf8",
  ),
) as {
  changed_by_v12: Record<string, ContactKind | null>;
  changed_split_by_v12: Record<string, ContactKind | null>;
};

/** The decision expected now: version 12's when it changed this text, otherwise the one the older test documents. */
export function nowExpected(text: string, documented: ContactKind | null): ContactKind | null {
  return text in eighth.changed_by_v12 ? eighth.changed_by_v12[text] : documented;
}
export const CHANGED_BY_V12 = eighth.changed_by_v12;

/** The same for a conversation, keyed by its messages joined with " | ". */
export function nowExpectedSplit(messages: string[], documented: ContactKind | null): ContactKind | null {
  const key = messages.join(" | ");
  return key in eighth.changed_split_by_v12 ? eighth.changed_split_by_v12[key] : documented;
}
