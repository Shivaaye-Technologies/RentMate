import { describe, expect, it } from "vitest";
import {
  buildSafePushPayload,
  DEFAULT_PUSH_PREFERENCES,
  PUSH_CATEGORIES,
  shouldDeliverPush,
  type PushEventKind,
} from "./payload.js";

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

describe("push event and preference contract", () => {
  const allKinds: PushEventKind[] = [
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

  it("maps every event kind to exactly one known category", () => {
    for (const kind of allKinds) {
      const { category } = buildSafePushPayload({ id: "e1", recipientId: "u1", kind });
      expect(PUSH_CATEGORIES).toContain(category);
    }
  });

  it("keeps preference categories identical to the web settings keys", () => {
    expect([...PUSH_CATEGORIES].sort()).toEqual(
      ["booking_reminders", "bookings", "calls", "likes", "matches", "messages", "nearby", "system"].sort(),
    );
    expect(DEFAULT_PUSH_PREFERENCES.nearby).toBe(false);
  });

  it.each(["has space", "user@example.com", "rentmate:nested", "x".repeat(129), "<script>"])(
    "rejects event ID %j that cannot form a safe tag",
    (id) => {
      expect(() => buildSafePushPayload({ id, recipientId: "u1", kind: "like_received" })).toThrow();
    },
  );

  it.each(["toString", "__proto__", "constructor", "booking_update"])(
    "rejects unsupported event kind %s",
    (kind) => {
      expect(() =>
        buildSafePushPayload({ id: "e1", recipientId: "u1", kind: kind as PushEventKind }),
      ).toThrow("Unsupported push event.");
    },
  );

  it("fails closed on non-boolean preference values, including for categories that default on", () => {
    expect(shouldDeliverPush("messages", { messages: "yes" } as unknown as { messages: boolean })).toBe(
      false,
    );
    expect(shouldDeliverPush("nearby", { nearby: 1 } as unknown as { nearby: boolean })).toBe(false);
    expect(shouldDeliverPush("unknown" as never, {})).toBe(false);
  });

  it("ignores inherited preference keys", () => {
    const inherited = Object.create({ nearby: true }) as Record<string, boolean>;
    expect(shouldDeliverPush("nearby", inherited)).toBe(false);
  });
});
