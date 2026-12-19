import { useCallback, useEffect, useMemo, useState } from "react";
import type { Booking } from "../market/marketData";
import { BOOKING_RPC } from "../market/bookingContract";
import { supabase } from "../supabase";
import { BookingLocationPicker, choicePayload, type PlaceChoice } from "./BookingLocationPicker";
import { GoogleAttribution } from "./GoogleAttribution";
import { LocationPermissionManager, useConsentedLocation } from "./LocationPermissionManager";
import { MapCanvas } from "./MapCanvas";
import { mapsApi, type LatLng } from "./mapsApi";
import { RoutePreview } from "./RoutePreview";

interface Proposal {
  id: string;
  proposed_by: string;
  kind: "google_place" | "custom";
  name: string;
  address: string | null;
  status: string;
  created_at: string;
}
interface PlaceEvent {
  id: number;
  actor: string | null;
  action: string;
  place_name: string | null;
  created_at: string;
}

const CHANGEABLE = new Set(["requested", "pending", "accepted"]);

/** Whether a booking's place can still change: only before it starts, and only while it is open. */
export function canChangePlace(b: Pick<Booking, "status" | "starts_at">, now = Date.now()): boolean {
  return CHANGEABLE.has(b.status) && Date.parse(b.starts_at) > now;
}

/** Upcoming or current bookings re-read a Google place to draw it; finished ones do not spend map calls. */
export function canShowLive(b: Pick<Booking, "status" | "ends_at">, now = Date.now()): boolean {
  return CHANGEABLE.has(b.status) && Date.parse(b.ends_at) > now;
}

/** "Confirmed meeting place" once the companion accepted; "Proposed" before that. */
export function placeStatusLabel(
  b: Pick<Booking, "meeting_place_confirmed_at" | "meeting_place_name">,
): string | null {
  if (!b.meeting_place_name) return null;
  return b.meeting_place_confirmed_at
    ? "Confirmed meeting place"
    : "Proposed meeting place (confirmed when accepted)";
}

const ACTION_TEXT: Record<string, string> = {
  set: "set the place",
  proposed: "suggested a new place",
  accepted: "accepted the new place",
  rejected: "declined the suggested place",
  withdrawn: "withdrew a suggestion",
  confirmed: "booking accepted: place confirmed",
};

/**
 * The meeting point for one booking, identical for member and companion: name, address, map pin, route from a
 * starting point the viewer chooses, Google Maps navigation, pending change suggestions and the full change history.
 */
export function BookingMeetingMap({
  booking: b,
  me,
  onChanged,
}: {
  booking: Booking;
  me: string;
  onChanged: () => void;
}) {
  const location = useConsentedLocation();
  const origin = location.state.status === "ready" ? location.state.point : null;
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [events, setEvents] = useState<PlaceEvent[]>([]);
  const [changing, setChanging] = useState(false);
  const [choice, setChoice] = useState<PlaceChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [p, e] = await Promise.all([
      supabase
        .from("booking_place_proposals")
        .select("id, proposed_by, kind, name, address, status, created_at")
        .eq("booking_id", b.id)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("booking_place_events")
        .select("id, actor, action, place_name, created_at")
        .eq("booking_id", b.id)
        .order("id", { ascending: true }),
    ]);
    setProposals((p.data as Proposal[] | null) ?? []);
    setEvents((e.data as PlaceEvent[] | null) ?? []);
  }, [b.id]);
  useEffect(() => {
    void load();
  }, [load]);

  const point: LatLng | null =
    b.meeting_lat != null && b.meeting_lng != null
      ? { lat: Number(b.meeting_lat), lng: Number(b.meeting_lng) }
      : null;
  const pins = useMemo(
    () => (point ? [{ id: b.id, position: point, title: b.meeting_place_name ?? "Meeting place" }] : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [b.id, point?.lat, point?.lng, b.meeting_place_name],
  );
  const pending = proposals.find((p) => p.status === "pending") ?? null;
  const changeable = canChangePlace(b);
  const who = (id: string | null) =>
    id === me ? "You" : id === b.member_id ? "Member" : id === b.companion_id ? "Companion" : "RentMate";

  async function submitChange() {
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      await mapsApi.setBookingPlace(b.id, choicePayload(choice));
      setNote(
        me === b.member_id && (b.status === "requested" || b.status === "pending")
          ? "Meeting place updated."
          : "Suggestion sent. The place changes only if the other person accepts.",
      );
      setChanging(false);
      setChoice(null);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the place.");
    } finally {
      setBusy(false);
    }
  }

  async function answer(action: "accept" | "reject" | "withdraw") {
    if (!pending) return;
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.rpc(BOOKING_RPC.answerPlace, {
      p_proposal: pending.id,
      p_action: action,
    });
    setBusy(false);
    if (e) return setError(e.message);
    await load();
    onChanged();
  }

  const label = placeStatusLabel(b);
  return (
    <section className="booking-meeting" aria-label="Meeting place">
      <h4>{label ?? "Meeting place"}</h4>
      {b.meeting_place_name ? (
        <p>
          <strong>{b.meeting_place_name}</strong>
          {b.meeting_place_address ? <span className="muted"> · {b.meeting_place_address}</span> : null}
        </p>
      ) : (
        <p>
          <strong>{b.meeting_point}</strong>{" "}
          <span className="muted">(typed when booking; not on the map)</span>
        </p>
      )}
      {pins.length ? <MapCanvas pins={pins} height={220} label={`Map of ${b.meeting_place_name}`} /> : null}
      {b.meeting_place_kind === "google_place" && !pins.length ? (
        <GoogleAttribution prefix="Place from" />
      ) : null}

      {pending ? (
        <div className="notice">
          <p>
            {who(pending.proposed_by)} suggested <strong>{pending.name}</strong>
            {pending.address ? `, ${pending.address}` : ""}. The meeting place changes only if accepted.
          </p>
          <div className="row-actions">
            {pending.proposed_by === me ? (
              <button
                type="button"
                className="btn soft"
                disabled={busy}
                onClick={() => void answer("withdraw")}
              >
                Withdraw suggestion
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn dark"
                  disabled={busy}
                  onClick={() => void answer("accept")}
                >
                  Accept new place
                </button>
                <button
                  type="button"
                  className="btn soft"
                  disabled={busy}
                  onClick={() => void answer("reject")}
                >
                  Keep current place
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}

      {b.meeting_place_name || b.meeting_point ? (
        <details>
          <summary>Route and directions</summary>
          <LocationPermissionManager location={location} />
          <RoutePreview
            origin={origin}
            dest={{
              placeId: b.meeting_place_id ?? null,
              name: b.meeting_place_name ?? b.meeting_point,
              address: b.meeting_place_address ?? null,
              location: point,
            }}
          />
        </details>
      ) : null}

      {changeable && !pending ? (
        changing ? (
          <div className="change-place">
            <BookingLocationPicker value={choice} onChange={setChoice} />
            <div className="row-actions">
              <button
                type="button"
                className="btn dark"
                disabled={!choice || busy}
                onClick={() => void submitChange()}
              >
                {busy ? "Saving…" : "Send this place"}
              </button>
              <button
                type="button"
                className="btn link"
                onClick={() => (setChanging(false), setChoice(null))}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn soft" onClick={() => setChanging(true)}>
            {b.meeting_place_name ? "Suggest a different place" : "Pin the place on the map"}
          </button>
        )
      ) : null}
      {note ? <p className="notice ok">{note}</p> : null}
      {error ? <p className="notice error">{error}</p> : null}

      {events.length ? (
        <details>
          <summary>Place history</summary>
          <ol className="place-history">
            {events.map((e) => (
              <li key={e.id}>
                <span className="muted small">{new Date(e.created_at).toLocaleString("en-IN")}</span>{" "}
                {who(e.actor)} {ACTION_TEXT[e.action] ?? e.action}
                {e.place_name ? `: ${e.place_name}` : ""}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}
