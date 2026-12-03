/**
 * The one booking contract shared by the website and the Android app (apps/mobile imports this file). Both clients
 * read the same columns and change bookings only through the same database functions, so a booking created or
 * changed on one platform looks identical on the other. The database (RLS + these functions) is the authority.
 */

/** Every booking column either client shows. Keep in sync with supabase/migrations (checked by tests). */
export const BOOKING_COLUMNS = [
  "id",
  "reference",
  "member_id",
  "companion_id",
  "service_title",
  "category",
  "pricing",
  "starts_at",
  "ends_at",
  "duration_minutes",
  "timezone",
  "price_inr",
  "commission_pct",
  "meeting_point",
  "note",
  "status",
  "cancellation_policy",
  "late_cancellation",
  "payment_status",
  "created_at",
  "checked_in_at",
  "meeting_place_kind",
  "meeting_place_id",
  "meeting_place_name",
  "meeting_place_address",
  "meeting_lat",
  "meeting_lng",
  "meeting_place_confirmed_at",
] as const;

export const BOOKING_SELECT = BOOKING_COLUMNS.join(", ");

/** Every booking state change goes through one of these server functions (never a direct table write). */
/** How many bookings both apps list (newest by start time first). One number, so both show the same bookings. */
export const BOOKING_LIST_LIMIT = 300;

export const BOOKING_RPC = {
  request: "booking_request",
  requestWithTokens: "booking_request_with_tokens",
  quote: "booking_token_quote",
  respond: "booking_respond",
  cancel: "booking_cancel",
  complete: "booking_complete",
  confirmMeetup: "booking_confirm_meetup",
  checkInCode: "booking_checkin_code",
  checkIn: "booking_check_in",
  dispute: "booking_dispute",
  expireStale: "booking_expire_stale",
  tokens: "my_booking_tokens",
  answerPlace: "booking_answer_place",
} as const;

export type BookingStatus =
  "pending" | "requested" | "accepted" | "rejected" | "cancelled" | "completed" | "expired" | "disputed";

/** The same status words on both platforms. */
export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  pending: "Awaiting payment",
  requested: "Waiting for the companion",
  accepted: "Confirmed",
  rejected: "Declined",
  cancelled: "Cancelled",
  completed: "Completed",
  expired: "Expired",
  disputed: "Under review",
};

/** Which side of a booking the signed-in person is on (null when it is not their booking). */
export function bookingRole(
  b: { member_id: string; companion_id: string },
  me: string,
): "member" | "companion" | null {
  return b.member_id === me ? "member" : b.companion_id === me ? "companion" : null;
}

/** "We met" (booking_confirm_meetup): only the member, only an accepted booking, only once it has started. */
export function canConfirmMeetup(
  b: { member_id: string; status: string; starts_at: string },
  me: string,
  now: number = Date.now(),
): boolean {
  return b.member_id === me && b.status === "accepted" && Date.parse(b.starts_at) <= now;
}

export type MeetingPlaceFields = {
  meeting_point: string;
  meeting_place_kind?: "google_place" | "custom" | null;
  meeting_place_id?: string | null;
  meeting_place_name?: string | null;
  meeting_place_address?: string | null;
  meeting_lat?: number | null;
  meeting_lng?: number | null;
  meeting_place_confirmed_at?: string | null;
};

/** What both platforms show as the meeting place, and whether it is confirmed. */
export function meetingPlaceView(b: MeetingPlaceFields): {
  name: string;
  address: string | null;
  confirmed: boolean;
} {
  return {
    name: b.meeting_place_name ?? b.meeting_point,
    address: b.meeting_place_address ?? null,
    confirmed: Boolean(b.meeting_place_confirmed_at),
  };
}

/** Official Google Maps directions link (fixed host; place ID when known). Same on web and Android. */
export function meetingDirectionsUrl(b: MeetingPlaceFields): string {
  const q = new URLSearchParams({ api: "1" });
  const v = meetingPlaceView(b);
  q.set(
    "destination",
    b.meeting_lat != null && b.meeting_lng != null
      ? `${b.meeting_lat},${b.meeting_lng}`
      : [v.name, v.address].filter(Boolean).join(", "),
  );
  if (b.meeting_place_id) q.set("destination_place_id", b.meeting_place_id);
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

/** Who may answer a pending place suggestion: the other participant accepts/rejects, the proposer withdraws. */
export function placeAnswerOptions(proposedBy: string, me: string): ("accept" | "reject" | "withdraw")[] {
  return proposedBy === me ? ["withdraw"] : ["accept", "reject"];
}
