import { describe, expect, it } from "vitest";
import { buildSafePushPayload, shouldDeliverPush, type PushEventKind } from "./payload.js";

describe("safe push payloads", () => {
  const kinds: PushEventKind[] = [
    "like_received",
    "match_created",
    "message_received",
    "booking_requested",
    "booking_accepted",
    "booking_confirmed",
    "booking_cancelled",
    "booking_reminder",
    "call_incoming",
    "call_missed",
    "nearby_activity",
    "verification_update",
    "account_safety_update",
  ];

  it.each(kinds)("creates generic, non-sensitive copy for %s", (kind) => {
    const payload = buildSafePushPayload({
      id: "event-123",
      recipientId: "user-456",
      kind,
      entityId: "private-entity-id",
    });
    expect(payload.title).toBe("RentMate");
    expect(payload.body).not.toContain("private-entity-id");
    expect(payload.tag).toBe("rentmate:event-123");
    expect(payload.path).toMatch(/^\/#/);
    expect(JSON.stringify(payload)).not.toMatch(/otp|latitude|longitude|secret|token/i);
  });

  it("does not allow caller-provided message text or destination fields", () => {
    const event = {
      id: "event-1",
      recipientId: "user-1",
      kind: "message_received" as const,
      body: "private message",
      path: "https://evil.example",
    };
    const payload = buildSafePushPayload(event);
    expect(payload.body).toBe("You have a new message.");
    expect(payload.path).toBe("/#chats");
  });

  it("requires event identity", () => {
    expect(() => buildSafePushPayload({ id: "", recipientId: "u", kind: "like_received" })).toThrow();
    expect(() => buildSafePushPayload({ id: "e", recipientId: "", kind: "like_received" })).toThrow();
  });
});

describe("push category preferences", () => {
  it("requires explicit opt-in for nearby activity", () => {
    expect(shouldDeliverPush("nearby", undefined)).toBe(false);
    expect(shouldDeliverPush("nearby", { nearby: false })).toBe(false);
    expect(shouldDeliverPush("nearby", { nearby: true })).toBe(true);
  });

  it("defaults ordinary categories on when preferences are missing", () => {
    for (const category of [
      "likes",
      "matches",
      "messages",
      "bookings",
      "booking_reminders",
      "calls",
      "system",
    ] as const) {
      expect(shouldDeliverPush(category, undefined)).toBe(true);
      expect(shouldDeliverPush(category, {})).toBe(true);
    }
  });

  it("preserves explicit opt-outs and never defaults nearby on", () => {
    expect(shouldDeliverPush("messages", { messages: false })).toBe(false);
    expect(shouldDeliverPush("nearby", {})).toBe(false);
    expect(shouldDeliverPush("nearby", { nearby: true })).toBe(true);
  });

  it("uses defaults for missing preferences and respects explicit opt-outs", () => {
    expect(shouldDeliverPush("messages", {})).toBe(true);
    expect(shouldDeliverPush("messages", { messages: false })).toBe(false);
    expect(shouldDeliverPush("messages", { messages: true })).toBe(true);
  });
});
