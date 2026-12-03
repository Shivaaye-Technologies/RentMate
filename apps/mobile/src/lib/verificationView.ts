/**
 * What the Verification screen shows, derived only from what the server returned. Nothing here can mark a check as
 * done: "verified" comes from my_verification_progress / my_verification_status, which read Supabase Auth (phone,
 * email) and signed vendor results (selfie, government ID).
 */
export type CheckKind = "phone" | "email" | "selfie" | "government_id";
export type CheckState =
  "verified" | "pending" | "failed" | "expired" | "revoked" | "not_started" | "unknown";

export const STATE_LABEL: Record<CheckState, string> = {
  verified: "Verified",
  pending: "In review",
  failed: "Needs another try",
  expired: "Expired, verify again",
  revoked: "Removed by RentMate",
  not_started: "Not started",
  unknown: "Status unavailable",
};

/** Maps the server rows; anything missing or unrecognised is "unknown", never verified. */
export function checkStates(
  rows: { kind: string; state: string }[] | null,
  kinds: CheckKind[],
): Record<CheckKind, CheckState> {
  const known = new Set<CheckState>(["verified", "pending", "failed", "expired", "revoked", "not_started"]);
  const out = {} as Record<CheckKind, CheckState>;
  for (const k of kinds) {
    const st = rows?.find((r) => r.kind === k)?.state;
    out[k] = st && known.has(st as CheckState) ? (st as CheckState) : "unknown";
  }
  return out;
}

/** Older servers only have my_verification_status (booleans): a true becomes verified, false stays not started. */
export function statesFromBooleans(
  s: Partial<Record<CheckKind, boolean>> | null,
  kinds: CheckKind[],
): Record<CheckKind, CheckState> {
  const out = {} as Record<CheckKind, CheckState>;
  for (const k of kinds) out[k] = s?.[k] === true ? "verified" : s ? "not_started" : "unknown";
  return out;
}

export function progress(states: Record<string, CheckState>): { done: number; total: number; ratio: number } {
  const values = Object.values(states);
  const done = values.filter((v) => v === "verified").length;
  return { done, total: values.length, ratio: values.length ? done / values.length : 0 };
}

/** Indian mobile numbers to E.164 (+91XXXXXXXXXX); null when it is not a valid Indian mobile number. */
export function normaliseIndianMobile(input: string): string | null {
  const digits = input.replace(/[\s()-]/g, "");
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits);
  return m ? `+91${m[1]}` : null;
}

/** Supabase Auth errors as members should read them. */
export function authErrorMessage(e: { message?: string; status?: number; code?: string } | null): string {
  const msg = (e?.message ?? "").toLowerCase();
  if (
    /sms|phone provider|unsupported phone|twilio|messagebird|vonage|textlocal/.test(msg) &&
    /provider|disabled|unsupported|not.*enabled/.test(msg)
  )
    return "SMS verification isn't switched on for RentMate yet. Your number was not changed.";
  if (/rate|too many|security purposes/.test(msg) || e?.status === 429)
    return "Too many attempts. Wait a minute and try again.";
  if (/expired|invalid.*(otp|token)|token.*(invalid|expired)/.test(msg))
    return "That code is wrong or has expired. Request a new one.";
  if (/already.*registered|already.*(in use|exists)/.test(msg))
    return "That number is already used by another account.";
  if (!e?.status) return "Can't reach RentMate. Check your connection and try again.";
  return "That didn't work. Try again in a moment.";
}

/** Server too old for this screen (the RPC does not exist yet): say so instead of a generic failure. */
export function isMissingRpc(e: { code?: string; message?: string } | null): boolean {
  return e?.code === "PGRST202" || /could not find the function/i.test(e?.message ?? "");
}
