import { describe, expect, it, vi } from "vitest";
import {
  browserMonitor,
  createBrowserMonitor,
  installGlobalHandlers,
  noopBrowserMonitor,
  safePage,
  scrubText,
} from "./monitoring";

const UID = "6f1c2a3b-0000-4000-8000-000000000001";

function monitor(sendLog: string[], page = "/") {
  return createBrowserMonitor({
    url: "https://collector.example/browser",
    environment: "test",
    send: (_url, body) => void sendLog.push(body),
    location: () => page,
    now: () => new Date("2026-12-18T00:00:00Z"),
  });
}

describe("browser error monitoring", () => {
  it("is off without VITE_MONITORING_URL, and the app's monitor is off in tests", () => {
    expect(createBrowserMonitor({ url: undefined })).toBe(noopBrowserMonitor);
    expect(createBrowserMonitor({ url: "" })).toBe(noopBrowserMonitor);
    expect(browserMonitor.enabled).toBe(false);
  });

  it("refuses http and malformed URLs", () => {
    expect(createBrowserMonitor({ url: "http://collector.example" })).toBe(noopBrowserMonitor);
    expect(createBrowserMonitor({ url: "nope" })).toBe(noopBrowserMonitor);
  });

  it("removes OTPs, passwords, tokens, card numbers, emails and phone numbers from what it sends", () => {
    const sent: string[] = [];
    const m = monitor(sent, `/booking/${UID}/otp/482913`);
    m.setUserId(UID);
    m.captureException(
      new Error(
        "verify failed: code 482913 for ana@example.com +91 98765 43210 card 4111 1111 1111 1111 Bearer eyJabc.eyJdef.sig token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1In0.c2lnbmF0dXJl",
      ),
      { otp: "482913", screen: "verification" },
    );
    expect(sent).toHaveLength(1);
    for (const s of ["482913", "ana@example.com", "98765", "4111", "eyJhbGciOiJIUzI1NiJ9", "eyJabc"])
      expect(sent[0]).not.toContain(s);
    const e = JSON.parse(sent[0]!);
    expect(e.tags).toEqual({ otp: "[redacted]", screen: "verification" });
    expect(e.page).toBe("/booking/:id/otp/:id");
    expect(e.userId).toBe(UID);
  });

  it("drops a user id that is not a pseudonymous uuid", () => {
    const sent: string[] = [];
    const m = monitor(sent);
    m.setUserId("ana@example.com");
    m.captureException(new Error("x"));
    expect(JSON.parse(sent[0]!).userId).toBeUndefined();
  });

  it("never sends the query string or hash (they can hold tokens)", () => {
    expect(safePage("/reset")).toBe("/reset");
    expect(safePage("/reset?token=Zx9shortTok#access_token=abc")).toBe("/reset");
    expect(scrubText("at https://site/reset?token=Zx9shortTok:1:2")).not.toContain("Zx9shortTok");
    const sent: string[] = [];
    monitor(sent, "/auth/callback").captureException(new Error("x"));
    expect(JSON.parse(sent[0]!).page).toBe("/auth/callback");
  });

  it("is rate-limited per page load and never throws", () => {
    const sent: string[] = [];
    const m = createBrowserMonitor({
      url: "https://c.example",
      send: (_u, b) => void sent.push(b),
      maxEvents: 2,
      location: () => "/",
    });
    for (let i = 0; i < 5; i++) m.captureException(new Error(`e${i}`));
    expect(sent).toHaveLength(2);
    const broken = createBrowserMonitor({
      url: "https://c.example",
      send: () => {
        throw new Error("network down");
      },
      location: () => "/",
    });
    expect(() => broken.captureException("string error")).not.toThrow();
  });

  it("listens for uncaught errors and unhandled rejections, and removes its listeners", () => {
    const sent: string[] = [];
    const m = monitor(sent);
    const target = new EventTarget() as unknown as Window;
    const remove = installGlobalHandlers(m, target);
    const err = new Event("error") as Event & { error?: unknown };
    err.error = new Error("boom for raj@x.in");
    target.dispatchEvent(err);
    const rej = new Event("unhandledrejection") as Event & { reason?: unknown };
    rej.reason = new Error("rejected");
    target.dispatchEvent(rej);
    expect(sent).toHaveLength(2);
    expect(sent[0]).not.toContain("raj@x.in");
    remove();
    target.dispatchEvent(err);
    expect(sent).toHaveLength(2);
  });

  it("installs nothing when monitoring is off", () => {
    const target = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    installGlobalHandlers(noopBrowserMonitor, target);
    expect(target.addEventListener).not.toHaveBeenCalled();
  });

  it("scrubs free text like the API does", () => {
    expect(scrubText(`{"token":"abc123def","password":"hunter2!"}`)).not.toMatch(/abc123def|hunter2/);
    expect(scrubText("Authorization: Basic dXNlcjpwYXNz")).not.toContain("dXNlcjpwYXNz");
    expect(scrubText("at 12.971, 77.594")).toBe("at [coords]");
    expect(scrubText("otp 123456 for a@b.co, Bearer abc")).toBe(
      "otp [digits] for [email], Bearer [redacted]",
    );
  });
});
