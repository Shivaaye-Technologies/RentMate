import { createClient } from "@supabase/supabase-js";

export interface ProposePlaceInput {
  bookingId: string;
  kind: "google_place" | "custom";
  placeId: string | null;
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  placeType: string | null;
}

export class PlaceStoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface BookingPlaceStore {
  /** Runs as the caller (their access token), so the database checks they are a participant. */
  propose(input: ProposePlaceInput): Promise<string>;
}

/** Maps database errors to HTTP answers without leaking internals. */
export function placeErrorStatus(code: string | undefined): number {
  if (code === "42501") return 404;
  if (code === "23514" || code === "22023") return 400;
  if (code === "P0001") return 409;
  return 503;
}

export class SupabaseBookingPlaceStore implements BookingPlaceStore {
  constructor(
    private readonly url: string,
    private readonly anonKey: string,
    private readonly accessToken: string,
    private readonly secret: string,
  ) {}

  async propose(i: ProposePlaceInput): Promise<string> {
    const db = createClient(this.url, this.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${this.accessToken}` } },
    });
    const { data, error } = await db.rpc("booking_propose_place", {
      p_secret: this.secret,
      p_booking: i.bookingId,
      p_kind: i.kind,
      p_place_id: i.placeId,
      p_name: i.name,
      p_address: i.address,
      p_lat: i.lat,
      p_lng: i.lng,
      p_place_type: i.placeType,
    });
    if (error) {
      const status = placeErrorStatus(error.code);
      throw new PlaceStoreError(
        status === 503 ? "The meeting place could not be saved. Try again." : error.message,
        status,
      );
    }
    return String(data);
  }
}
