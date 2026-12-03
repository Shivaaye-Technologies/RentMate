/**
 * What the Verification screen shows, derived only from what the server returned. Nothing here can mark a check as
 * done: "verified" comes from my_verification_progress / my_verification_status, which read Supabase Auth (phone,
 * email) and signed vendor results (selfie, government ID).
 */
export {
  STATE_LABEL,
  checkStates,
  isMissingRpc,
  progress,
  statesFromBooleans,
  verificationKinds,
  type CheckKind,
  type CheckState,
} from "../../../web/src/verificationStates";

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
