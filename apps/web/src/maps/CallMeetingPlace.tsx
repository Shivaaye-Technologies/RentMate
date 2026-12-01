import { useCallback, useEffect, useState } from "react";
import type { Booking } from "../market/marketData";
import { supabase } from "../supabase";
import { BookingMeetingMap } from "./BookingMeetingMap";

/**
 * During a call: the meeting place of the next booking between the two people, if there is one. This is a booking
 * location both agreed on (or are agreeing on), never anyone's live location: no GPS is read or shared because a
 * call started. Directions open in Google Maps in a new tab, so the call keeps running here.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function CallMeetingPlace({ me, peer }: { me: string; peer: string }) {
  const [open, setOpen] = useState(false);
  const [booking, setBooking] = useState<Booking | null | undefined>(undefined);

  const load = useCallback(async () => {
    if (!UUID.test(me) || !UUID.test(peer)) return setBooking(null);
    const { data } = await supabase
      .from("bookings")
      .select(
        "id, reference, member_id, companion_id, service_title, starts_at, ends_at, status, meeting_point, meeting_place_kind, meeting_place_id, meeting_place_name, meeting_place_address, meeting_lat, meeting_lng, meeting_place_confirmed_at",
      )
      .or(`and(member_id.eq.${me},companion_id.eq.${peer}),and(member_id.eq.${peer},companion_id.eq.${me})`)
      .in("status", ["requested", "pending", "accepted"])
      .gt("ends_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(1);
    setBooking(((data as Booking[] | null) ?? [])[0] ?? null);
  }, [me, peer]);

  useEffect(() => {
    if (open && booking === undefined) void load();
  }, [open, booking, load]);

  return (
    <div className="call-place">
      <button
        type="button"
        className="btn soft small"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        📍 Meeting place
      </button>
      {open ? (
        <div className="call-place-panel">
          {booking === undefined ? (
            <p className="muted">Loading…</p>
          ) : booking === null ? (
            <p className="muted">
              No upcoming booking with this person. A meeting place can be shared once you book a meetup.
            </p>
          ) : (
            <>
              <p className="muted small">
                Booking {booking.reference} · {new Date(booking.starts_at).toLocaleString("en-IN")}. This is
                the agreed booking place, not anyone&apos;s live location.
              </p>
              <BookingMeetingMap booking={booking} me={me} onChanged={() => void load()} />
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
