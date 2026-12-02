/**
 * Verification status and refusals (supabase/migrations/20261203090000_verification_and_companion_eligibility.sql).
 * The database is the authority: it reads phone and email confirmation from Supabase Auth and stores selfie and ID
 * results only from a signed vendor webhook or an audited admin review. This module only explains what it says; it
 * never shows a check as done unless the database returned true for it. Shared with the Android app.
 */
export type VerificationKind = "phone" | "email" | "selfie" | "government_id";

export interface VerificationStatus {
  phone: boolean;
  email: boolean;
  selfie: boolean;
  government_id: boolean;
  enforced: boolean;
  member_ready: boolean;
  companion_ready: boolean;
}

export const VERIFICATION_LABELS: Record<VerificationKind, string> = {
  phone: "Phone number",
  email: "Email address",
  selfie: "Selfie (liveness check)",
  government_id: "Government ID and age (companions)",
};

export const VERIFICATION_HINTS: Record<VerificationKind, string> = {
  phone: "Confirmed with a one-time code sent by SMS.",
  email: "Confirmed with the code or link sent to your email.",
  selfie: "A short live selfie check by our verification partner. RentMate keeps the result, not the photo.",
  government_id:
    "Checked by our verification partner. RentMate keeps only the result, that you are 18+, and the last 4 characters.",
};

/** One row per check, in the order members do them. Companions also see the government ID row. */
export function verificationSteps(
  s: VerificationStatus | null,
  companion: boolean,
): { kind: VerificationKind; label: string; hint: string; done: boolean }[] {
  const kinds: VerificationKind[] = companion
    ? ["phone", "email", "selfie", "government_id"]
    : ["phone", "email", "selfie"];
  return kinds.map((kind) => ({
    kind,
    label: VERIFICATION_LABELS[kind],
    hint: VERIFICATION_HINTS[kind],
    // Unknown (not loaded, or the database is older) is never shown as done.
    done: s?.[kind] === true,
  }));
}

const NAMES: Record<string, string> = {
  phone: "phone number",
  email: "email address",
  selfie: "selfie",
  government_id: "government ID",
};

function list(items: string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * A database refusal from the verification or companion-eligibility rules, as members should see it, or null when
 * the error is something else. Reads the structured detail ("verification:phone,selfie" or "companion:premium").
 */
export function verificationErrorMessage(
  e: { code?: string; details?: string | null } | null,
): string | null {
  const d = e?.details ?? "";
  const v = /^verification:([a-z_,]+)$/.exec(d);
  if (v) {
    const missing = v[1]
      .split(",")
      .map((k) => NAMES[k])
      .filter(Boolean);
    if (missing.length === 0) return null;
    return `Verify your ${list(missing)} first. Open Profile → Verification to finish.`;
  }
  const c = /^companion:([a-z_,]+)$/.exec(d);
  if (c) {
    const first = c[1].split(",")[0];
    if (first === "not_approved") return "This companion is not available for bookings.";
    if (first === "verification") return "This companion has not finished identity and age verification yet.";
    if (first === "premium")
      return "This companion needs an active Premium membership before taking bookings.";
  }
  return null;
}

/** What a companion is told about their own eligibility (my_companion_eligibility). */
export function companionBlockerText(blockers: string[]): string[] {
  return blockers.map((b) =>
    b === "not_approved"
      ? "Your companion profile is waiting for approval."
      : b === "verification"
        ? "Finish phone, email, selfie and government ID verification."
        : b === "premium"
          ? "An active Premium membership is required to take bookings."
          : "Something is blocking bookings. Contact support.",
  );
}
