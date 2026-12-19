/**
 * Phone verification on the website, the same flow as the Android app: Supabase Auth sends a 6-digit code to the new
 * number (updateUser({ phone })) and confirms it (verifyOtp type "phone_change"). Supabase Auth generates the code,
 * expires it and accepts it once; the server-side Send SMS hook (POST /api/v1/hooks/send-sms) decides whether it may be
 * sent (Indian mobile numbers only, per-account, per-number and platform limits, one SMS per delivery). The database
 * then sees the confirmed number (auth.users.phone_confirmed_at), which is what private.is_verified('phone') reads.
 * Nothing here stores the code; the number stays in memory until the page is left.
 */

/** Seconds before "Send a new code" is offered again (the server limits apply regardless). */
export const RESEND_SECONDS = 60;

/** "+91XXXXXXXXXX" for an Indian mobile number typed in any common way, else null. */
export function normaliseIndianMobile(input: string): string | null {
  const digits = input.replace(/[\s()-]/g, "");
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits);
  return m ? `+91${m[1]}` : null;
}

/** "+91 ••••• •••10": the last two digits, enough to recognise the number, not to read it over a shoulder. */
export function maskedPhone(e164: string): string {
  const d = e164.replace(/^\+91/, "");
  return d.length === 10 ? `+91 ••••• •••${d.slice(8)}` : "your number";
}

export function isSixDigitCode(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}

/** Supabase Auth and hook errors as members should read them (same wording as the Android app). */
export function phoneErrorMessage(e: { message?: string; status?: number; code?: string } | null): string {
  const msg = (e?.message ?? "").toLowerCase();
  if (/indian mobile/.test(msg)) return "Codes can only be sent to Indian mobile numbers.";
  if (/confirm a new phone number/.test(msg)) return "Enter the new number you want to verify.";
  if (
    /isn't switched on|not switched on|sms provider|phone provider|unsupported phone/.test(msg) ||
    (/sms/.test(msg) && /provider|disabled|unsupported|not.*enabled/.test(msg))
  )
    return "SMS verification isn't switched on for RentMate yet. Your number was not changed.";
  if (/rate|too many|security purposes/.test(msg) || e?.status === 429)
    return "Too many attempts. Wait a while and try again.";
  if (/expired|invalid.*(otp|token)|token.*(invalid|expired)/.test(msg))
    return "That code is wrong or has expired. Request a new one.";
  if (/already.*registered|already.*(in use|exists)/.test(msg))
    return "That number is already used by another account.";
  if (!e?.status) return "Can't reach RentMate. Check your connection and try again.";
  return "That didn't work. Try again in a moment.";
}

/** The two Supabase Auth calls the flow uses (the real client in the app, a fake in tests). */
export interface PhoneAuth {
  updateUser(attrs: { phone: string }): Promise<{ error: { message?: string; status?: number } | null }>;
  verifyOtp(params: {
    phone: string;
    token: string;
    type: "phone_change";
  }): Promise<{ error: { message?: string; status?: number } | null }>;
}

export type PhoneStep = { ok: true; phone: string } | { ok: false; message: string };

/** Asks Supabase Auth to text a code to the number. */
export async function sendPhoneCode(auth: PhoneAuth, typed: string): Promise<PhoneStep> {
  const phone = normaliseIndianMobile(typed);
  if (!phone) return { ok: false, message: "Enter a 10-digit Indian mobile number." };
  try {
    const { error } = await auth.updateUser({ phone });
    return error ? { ok: false, message: phoneErrorMessage(error) } : { ok: true, phone };
  } catch {
    return { ok: false, message: phoneErrorMessage(null) };
  }
}

/** Confirms the code Supabase Auth sent. */
export async function confirmPhoneCode(auth: PhoneAuth, phone: string, code: string): Promise<PhoneStep> {
  if (!isSixDigitCode(code)) return { ok: false, message: "Enter the 6-digit code." };
  try {
    const { error } = await auth.verifyOtp({ phone, token: code.trim(), type: "phone_change" });
    return error ? { ok: false, message: phoneErrorMessage(error) } : { ok: true, phone };
  } catch {
    return { ok: false, message: phoneErrorMessage(null) };
  }
}
