export const PUSH_CATEGORIES = [
  "likes",
  "matches",
  "messages",
  "bookings",
  "booking_reminders",
  "calls",
  "nearby",
  "system",
] as const;

export type PushCategory = (typeof PUSH_CATEGORIES)[number];

export type PushEventKind =
  | "like_received"
  | "match_created"
  | "message_received"
  | "booking_requested"
  | "booking_accepted"
  | "booking_confirmed"
  | "booking_cancelled"
  | "booking_reminder"
  | "call_incoming"
  | "call_missed"
  | "nearby_activity"
  | "verification_update"
  | "account_safety_update";

export interface PushEvent {
  id: string;
  recipientId: string;
  kind: PushEventKind;
  /** An opaque internal entity ID; never rendered in the notification text. */
  entityId?: string;
}

export interface SafePushPayload {
  title: "RentMate";
  body: string;
  category: PushCategory;
  tag: string;
  /** Relative same-origin path only. The client must still require authentication. */
  path: string;
}

const COPY: Record<PushEventKind, { category: PushCategory; body: string; path: string }> = {
  like_received: { category: "likes", body: "You have a new update.", path: "/#likes" },
  match_created: { category: "matches", body: "You have a new match.", path: "/#matches" },
  message_received: { category: "messages", body: "You have a new message.", path: "/#chats" },
  booking_requested: { category: "bookings", body: "You have a booking request.", path: "/#bookings" },
  booking_accepted: { category: "bookings", body: "A booking was accepted.", path: "/#bookings" },
  booking_confirmed: { category: "bookings", body: "A booking was confirmed.", path: "/#bookings" },
  booking_cancelled: { category: "bookings", body: "A booking was updated.", path: "/#bookings" },
  booking_reminder: {
    category: "booking_reminders",
    body: "You have an upcoming booking.",
    path: "/#bookings",
  },
  call_incoming: { category: "calls", body: "You have an incoming call.", path: "/#chats" },
  call_missed: { category: "calls", body: "You missed a call.", path: "/#chats" },
  nearby_activity: { category: "nearby", body: "There is new nearby activity.", path: "/#nearby" },
  verification_update: { category: "system", body: "Your account status has an update.", path: "/#profile" },
  account_safety_update: {
    category: "system",
    body: "There is an important account update.",
    path: "/#profile",
  },
};

/**
 * Builds a privacy-preserving notification. Never accepts caller-supplied
 * title/body/path, message text, coordinates, OTPs, or profile details.
 */
export function buildSafePushPayload(event: PushEvent): SafePushPayload {
  if (!event.id || !event.recipientId) throw new Error("Invalid push event.");
  const copy = COPY[event.kind];
  if (!copy) throw new Error("Unsupported push event.");
  return {
    title: "RentMate",
    body: copy.body,
    category: copy.category,
    tag: `rentmate:${event.id}`,
    path: copy.path,
  };
}

/** Nearby activity is opt-in; missing preferences fail closed for that category. */
export function shouldDeliverPush(
  category: PushCategory,
  preferences: Partial<Record<PushCategory, boolean>> | null | undefined,
): boolean {
  if (category === "nearby") return preferences?.nearby === true;
  return preferences?.[category] === true;
}
