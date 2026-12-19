import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  confirmPhoneCode,
  isSixDigitCode,
  maskedPhone,
  normaliseIndianMobile,
  phoneErrorMessage,
  sendPhoneCode,
  type PhoneAuth,
} from "./phoneVerification";

function fakeAuth(
  opts: {
    sendError?: { message: string; status?: number };
    verifyError?: { message: string; status?: number };
    throws?: boolean;
  } = {},
) {
  const calls: string[] = [];
  const auth: PhoneAuth = {
    async updateUser(a) {
      calls.push(`update ${a.phone}`);
      if (opts.throws) throw new Error("offline");
      return { error: opts.sendError ?? null };
    },
    async verifyOtp(p) {
      calls.push(`verify ${p.phone} ${p.token} ${p.type}`);
      if (opts.throws) throw new Error("offline");
      return { error: opts.verifyError ?? null };
    },
  };
  return { auth, calls };
}

describe("phone numbers and codes", () => {
  it("accepts Indian mobile numbers typed any common way", () => {
    for (const n of ["98765 43210", "+91 98765-43210", "09876543210", "919876543210", "(98765) 43210"])
      expect(normaliseIndianMobile(n)).toBe("+919876543210");
    for (const n of ["58765 43210", "+1 415 555 0100", "98765", "98765 432100", ""])
      expect(normaliseIndianMobile(n)).toBeNull();
  });
  it("masks the number when showing where the code went", () => {
    expect(maskedPhone("+919876543210")).toBe("+91 ••••• •••10");
    expect(maskedPhone("+1415")).toBe("your number");
  });
  it("needs exactly six digits", () => {
    expect(isSixDigitCode("482913")).toBe(true);
    expect(isSixDigitCode(" 482913 ")).toBe(true);
    for (const c of ["48291", "4829134", "48a913", ""]) expect(isSixDigitCode(c)).toBe(false);
  });
});

describe("the web phone flow (same Supabase Auth calls as Android)", () => {
  it("sends the code to the normalised number, then confirms it as a phone change", async () => {
    const { auth, calls } = fakeAuth();
    const sent = await sendPhoneCode(auth, "98765 43210");
    expect(sent).toEqual({ ok: true, phone: "+919876543210" });
    const done = await confirmPhoneCode(auth, "+919876543210", " 482913 ");
    expect(done.ok).toBe(true);
    expect(calls).toEqual(["update +919876543210", "verify +919876543210 482913 phone_change"]);
  });
  it("never calls Supabase for an invalid number or code", async () => {
    const { auth, calls } = fakeAuth();
    expect(await sendPhoneCode(auth, "12345")).toEqual({
      ok: false,
      message: "Enter a 10-digit Indian mobile number.",
    });
    expect(await confirmPhoneCode(auth, "+919876543210", "12")).toEqual({
      ok: false,
      message: "Enter the 6-digit code.",
    });
    expect(calls).toEqual([]);
  });
  it("explains each refusal in plain words", async () => {
    const cases: [{ message: string; status?: number }, RegExp][] = [
      [{ message: "SMS verification isn't switched on for RentMate yet.", status: 500 }, /isn't switched on/],
      [{ message: "Error sending sms: hook returned an error", status: 500 }, /didn't work/],
      [{ message: "Codes can only be sent to Indian mobile numbers.", status: 500 }, /Indian mobile numbers/],
      [
        { message: "Too many codes requested. Wait a while and try again.", status: 429 },
        /Too many attempts/,
      ],
      [
        { message: "For security purposes, you can only request this after 52 seconds.", status: 429 },
        /Too many attempts/,
      ],
      [{ message: "A user with this phone number has already been registered", status: 422 }, /already used/],
    ];
    for (const [error, text] of cases) {
      const { auth } = fakeAuth({ sendError: error });
      const r = await sendPhoneCode(auth, "9876543210");
      expect(r.ok).toBe(false);
      expect(r.ok ? "" : r.message).toMatch(text);
    }
    const { auth } = fakeAuth({ verifyError: { message: "Token has expired or is invalid", status: 403 } });
    const r = await confirmPhoneCode(auth, "+919876543210", "482913");
    expect(r.ok ? "" : r.message).toMatch(/wrong or has expired/);
  });
  it("a network failure is reported, not thrown", async () => {
    const { auth } = fakeAuth({ throws: true });
    expect(await sendPhoneCode(auth, "9876543210")).toEqual({ ok: false, message: phoneErrorMessage(null) });
    expect((await confirmPhoneCode(auth, "+919876543210", "482913")).ok).toBe(false);
  });
});

describe("Profile → Verification shows the phone form", () => {
  it("offers the form until the server reports the phone verified, then reloads the checks", () => {
    const src = readFileSync(new URL("./components/VerificationPanel.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/states\.phone !== "verified" && <PhoneCodeForm/);
    expect(src).toMatch(/\[me, forced, reload\]/);
    expect(src).toMatch(/autoComplete="one-time-code"/);
    // The code is never written to storage, logs or the URL.
    expect(src).not.toMatch(/localStorage|sessionStorage|console\.(log|info)\(.*code/);
  });
  it("the shared normaliser matches the Android app's", () => {
    const android = readFileSync(
      new URL("../../mobile/src/lib/verificationView.ts", import.meta.url),
      "utf8",
    );
    expect(android).toContain("/^(?:\\+?91|0)?([6-9]\\d{9})$/");
  });
});
