import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ContactKind } from "./contactGuard";

// Decisions that a later contact-guard version changed on purpose, read by the older version tests so every change is
// explicit and listed in one place: docs/reviews/evidence/eighth-review-remediation-corpus.json ("changed_by_v12") and
// docs/reviews/evidence/ninth-review-v13-corpus.json ("changed_by_v13") and
// docs/reviews/evidence/tenth-review-v14-corpus.json ("changed_by_v14"). The newest change wins.
const evidence = (file: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "docs", "reviews", "evidence", file), "utf8"));
const eighth = evidence("eighth-review-remediation-corpus.json") as {
  changed_by_v12: Record<string, ContactKind | null>;
  changed_split_by_v12: Record<string, ContactKind | null>;
};
const ninth = evidence("ninth-review-v13-corpus.json") as {
  changed_by_v13: Record<string, ContactKind | null>;
  changed_split_by_v13: Record<string, ContactKind | null>;
};

const tenth = evidence("tenth-review-v14-corpus.json") as {
  changed_by_v14: Record<string, ContactKind | null>;
  changed_split_by_v14: Record<string, ContactKind | null>;
};

/** The decision expected now: the newest version's when it changed this text, otherwise the documented one. */
export function nowExpected(text: string, documented: ContactKind | null): ContactKind | null {
  if (text in tenth.changed_by_v14) return tenth.changed_by_v14[text];
  if (text in ninth.changed_by_v13) return ninth.changed_by_v13[text];
  return text in eighth.changed_by_v12 ? eighth.changed_by_v12[text] : documented;
}
export const CHANGED_BY_V12 = eighth.changed_by_v12;
export const CHANGED_BY_V13 = ninth.changed_by_v13;
export const CHANGED_BY_V14 = tenth.changed_by_v14;
export const CHANGED_SPLIT_BY_V14 = tenth.changed_split_by_v14;

/** The same for a conversation, keyed by its messages joined with " | ". */
export function nowExpectedSplit(messages: string[], documented: ContactKind | null): ContactKind | null {
  const key = messages.join(" | ");
  if (key in tenth.changed_split_by_v14) return tenth.changed_split_by_v14[key];
  if (key in ninth.changed_split_by_v13) return ninth.changed_split_by_v13[key];
  return key in eighth.changed_split_by_v12 ? eighth.changed_split_by_v12[key] : documented;
}
