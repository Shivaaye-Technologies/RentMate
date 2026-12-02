import { apiBaseUrl } from "../api";
import { supabase } from "../supabase";

/**
 * Google Maps for RentMate, through the RentMate API: the server holds the Places/Routes key, the browser holds only a
 * referrer-restricted Maps JavaScript key for drawing the map. Coordinates are sent in request bodies and kept only in
 * memory; nothing here stores a member's location.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Place {
  id: string;
  name: string;
  address: string | null;
  location: LatLng | null;
  types: string[];
  primaryType: string | null;
  rating: number | null;
  ratingCount: number | null;
  openNow: boolean | null;
  photo: { name: string; attributions: { name: string; uri: string | null }[] } | null;
  mapsUri: string | null;
  /** Suitable as a meeting point (public type, not a stay or a home). */
  meetup?: boolean;
}

export interface PlaceFull extends Place {
  weekdayHours: string[];
  businessStatus: string | null;
}

export interface Route {
  distanceMeters: number | null;
  durationSeconds: number | null;
  polyline: string | null;
}

export const CATEGORIES = [
  { key: "cafes", label: "Cafes" },
  { key: "restaurants", label: "Restaurants" },
  { key: "parks", label: "Parks & gardens" },
  { key: "shopping", label: "Malls & markets" },
  { key: "sightseeing", label: "Sightseeing" },
  { key: "entertainment", label: "Entertainment" },
] as const;
export type Category = (typeof CATEGORIES)[number]["key"];

export const TRAVEL_MODES = [
  { key: "DRIVE", label: "Car" },
  { key: "TWO_WHEELER", label: "Bike" },
  { key: "TRANSIT", label: "Transit" },
  { key: "WALK", label: "Walk" },
] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number]["key"];

export class MapsApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;

async function token(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new MapsApiError("Sign in again to use maps.", 401);
  return t;
}

export async function mapsCall<T>(
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown } = {},
  fetchFn: Fetch = fetch,
  base = apiBaseUrl(),
  getToken: () => Promise<string> = token,
): Promise<T> {
  let res: Response;
  try {
    res = await fetchFn(`${base}/api/v1${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        Authorization: `Bearer ${await getToken()}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (e) {
    if (e instanceof MapsApiError) throw e;
    throw new MapsApiError("Can't reach RentMate. Check your connection and try again.", 0);
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) {
    throw new MapsApiError(body?.error ?? `Maps request failed (error ${res.status}).`, res.status);
  }
  return body;
}

export const mapsApi = {
  config: (f?: Fetch) => mapsCall<{ enabled: boolean }>("/places/config", {}, f),
  nearby: (center: LatLng, radius: number, category: Category, f?: Fetch) =>
    mapsCall<{ places: Place[] }>("/places/nearby", { body: { center, radius, category } }, f).then(
      (r) => r.places,
    ),
  search: (query: string, near: LatLng | null, f?: Fetch) =>
    mapsCall<{ places: Place[] }>("/places/search", { body: { query, near } }, f).then((r) => r.places),
  details: (id: string, f?: Fetch) =>
    mapsCall<{ place: PlaceFull }>(`/places/details/${encodeURIComponent(id)}`, {}, f).then((r) => r.place),
  photo: (name: string, width = 480, f?: Fetch) =>
    mapsCall<{ uri: string | null }>("/places/photo", { body: { name, width } }, f).then((r) => r.uri),
  route: (origin: LatLng, dest: { placeId: string } | { destination: LatLng }, mode: TravelMode, f?: Fetch) =>
    mapsCall<{ route: Route }>("/places/route", { body: { origin, ...dest, mode } }, f).then((r) => r.route),
  /** The browser sends only the Google place ID; the server looks the place up with Google itself. */
  setBookingPlace: (
    bookingId: string,
    place: { kind: "google_place"; placeId: string } | { kind: "custom"; name: string; address: string },
    f?: Fetch,
  ) =>
    mapsCall<{ proposal: string }>(
      `/bookings/${encodeURIComponent(bookingId)}/place`,
      { body: place },
      f,
    ).then((r) => r.proposal),
};

/** Google Maps directions link (official Maps URLs). Opens the app on phones; RentMate stays open in its own tab. */
export function googleMapsDirectionsUrl(
  dest: { placeId?: string | null; name: string; address?: string | null; location?: LatLng | null },
  mode?: TravelMode,
): string {
  const q = new URLSearchParams({ api: "1" });
  q.set(
    "destination",
    dest.location
      ? `${dest.location.lat},${dest.location.lng}`
      : [dest.name, dest.address].filter(Boolean).join(", "),
  );
  if (dest.placeId) q.set("destination_place_id", dest.placeId);
  const travel = {
    DRIVE: "driving",
    TWO_WHEELER: "two-wheeler",
    TRANSIT: "transit",
    WALK: "walking",
  } as const;
  if (mode) q.set("travelmode", travel[mode]);
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

/** Decodes a Google encoded polyline into points. */
export function decodePolyline(encoded: string): LatLng[] {
  const points: LatLng[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      b = encoded.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && i < encoded.length + 1);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < encoded.length) {
    lat += next();
    lng += next();
    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

/** Straight-line distance in km (for sorting and "about" labels; travel distance comes from the Routes API). */
export function haversineKm(a: LatLng, b: LatLng): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(r(b.lat - a.lat) / 2) ** 2 +
    Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function formatDistance(meters: number | null): string | null {
  if (meters == null) return null;
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0)} km`;
}

export function formatDuration(seconds: number | null): string | null {
  if (seconds == null) return null;
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim();
}

export function categoryLabel(types: string[]): string {
  const t = types.join(" ");
  if (/cafe|coffee|tea_house|bakery/.test(t)) return "Cafe";
  if (/restaurant|food_court/.test(t)) return "Restaurant";
  if (/park|garden/.test(t)) return "Park";
  if (/shopping_mall|market|department_store|book_store/.test(t)) return "Shopping";
  if (/museum|gallery|attraction|landmark|monument|cultural/.test(t)) return "Sightseeing";
  if (/movie|bowling|amusement|aquarium|zoo/.test(t)) return "Entertainment";
  return "Place";
}
