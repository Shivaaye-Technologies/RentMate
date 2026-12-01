/**
 * Server-side Google Maps Platform client: Places API (New) and Routes API. The key stays on the server (restrict it
 * to these two APIs and the API's outbound IPs). Results are passed through as Google returned them: nothing here
 * invents ratings, opening hours, distances or durations, and missing fields stay missing.
 */

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface PlaceSummary {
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
}

export interface PlaceDetails extends PlaceSummary {
  weekdayHours: string[];
  businessStatus: string | null;
}

export interface RouteSummary {
  distanceMeters: number | null;
  durationSeconds: number | null;
  polyline: string | null;
}

/** Meetup categories: public, busy places only. Never homes, hotels or other private rooms. */
export const CATEGORY_TYPES = {
  cafes: ["cafe", "coffee_shop", "tea_house", "bakery"],
  restaurants: ["restaurant", "food_court"],
  shopping: ["shopping_mall", "market", "department_store", "book_store"],
  parks: ["park", "garden", "botanical_garden", "national_park"],
  sightseeing: [
    "tourist_attraction",
    "museum",
    "art_gallery",
    "historical_landmark",
    "monument",
    "cultural_center",
  ],
  entertainment: ["movie_theater", "bowling_alley", "amusement_center", "amusement_park", "aquarium", "zoo"],
} as const;
export type PlaceCategory = keyof typeof CATEGORY_TYPES;

const PUBLIC_TYPES = new Set<string>([
  ...Object.values(CATEGORY_TYPES).flat(),
  "plaza",
  "library",
  "cafeteria",
]);
const PRIVATE_TYPES = new Set([
  "lodging",
  "hotel",
  "motel",
  "guest_house",
  "hostel",
  "bed_and_breakfast",
  "resort_hotel",
  "extended_stay_hotel",
  "inn",
  "private_guest_room",
  "apartment_building",
  "apartment_complex",
  "condominium_complex",
  "housing_complex",
  "premise",
  "subpremise",
  "street_address",
]);

/** A place is a suitable public meetup point if it has a public type and nothing that marks it private or a stay. */
export function isPublicMeetupPlace(types: readonly string[]): boolean {
  return types.some((t) => PUBLIC_TYPES.has(t)) && !types.some((t) => PRIVATE_TYPES.has(t));
}

const SUMMARY_FIELDS = [
  "id",
  "displayName",
  "formattedAddress",
  "location",
  "types",
  "primaryType",
  "rating",
  "userRatingCount",
  "currentOpeningHours.openNow",
  "photos",
  "googleMapsUri",
];
const DETAIL_FIELDS = [...SUMMARY_FIELDS, "regularOpeningHours.weekdayDescriptions", "businessStatus"];

export class MapsError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface RawPlace {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  types?: string[];
  primaryType?: string;
  rating?: number;
  userRatingCount?: number;
  currentOpeningHours?: { openNow?: boolean };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  photos?: { name?: string; authorAttributions?: { displayName?: string; uri?: string }[] }[];
  googleMapsUri?: string;
  businessStatus?: string;
}

export function toSummary(p: RawPlace): PlaceSummary | null {
  if (!p.id || !p.displayName?.text) return null;
  const loc =
    typeof p.location?.latitude === "number" && typeof p.location?.longitude === "number"
      ? { lat: p.location.latitude, lng: p.location.longitude }
      : null;
  const ph = p.photos?.find((x) => typeof x.name === "string");
  return {
    id: p.id,
    name: p.displayName.text,
    address: p.formattedAddress ?? null,
    location: loc,
    types: p.types ?? [],
    primaryType: p.primaryType ?? null,
    rating: typeof p.rating === "number" ? p.rating : null,
    ratingCount: typeof p.userRatingCount === "number" ? p.userRatingCount : null,
    openNow: typeof p.currentOpeningHours?.openNow === "boolean" ? p.currentOpeningHours.openNow : null,
    photo: ph?.name
      ? {
          name: ph.name,
          attributions: (ph.authorAttributions ?? [])
            .filter((a) => a.displayName)
            .map((a) => ({ name: a.displayName!, uri: a.uri ?? null })),
        }
      : null,
    mapsUri: p.googleMapsUri ?? null,
  };
}

/** "123s" -> 123 (Routes API durations). */
export function parseDuration(d: unknown): number | null {
  if (typeof d !== "string") return null;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(d);
  return m ? Math.round(Number(m[1])) : null;
}

export const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;
export const PHOTO_NAME = /^places\/[A-Za-z0-9_-]{10,300}\/photos\/[A-Za-z0-9_-]{10,800}$/;

export class GoogleMapsClient {
  constructor(
    private readonly key: string,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  private async call<T>(url: string, init: RequestInit, fieldMask?: string): Promise<T> {
    const headers: Record<string, string> = {
      "X-Goog-Api-Key": this.key,
      "Content-Type": "application/json",
    };
    if (fieldMask) headers["X-Goog-FieldMask"] = fieldMask;
    let res: Response;
    try {
      res = await this.fetchImpl(url, { ...init, headers, signal: AbortSignal.timeout(8000) });
    } catch {
      throw new MapsError("Google Maps could not be reached. Try again.", 502);
    }
    if (res.status === 404) throw new MapsError("Place not found.", 404);
    if (res.status === 429) throw new MapsError("Too many map searches right now. Try again shortly.", 429);
    if (!res.ok) throw new MapsError("Google Maps could not answer. Try again.", 502);
    return (await res.json()) as T;
  }

  async nearby(center: LatLng, radiusMeters: number, category: PlaceCategory): Promise<PlaceSummary[]> {
    const body = {
      includedTypes: CATEGORY_TYPES[category],
      maxResultCount: 20,
      rankPreference: "DISTANCE",
      locationRestriction: {
        circle: { center: { latitude: center.lat, longitude: center.lng }, radius: radiusMeters },
      },
    };
    const data = await this.call<{ places?: RawPlace[] }>(
      "https://places.googleapis.com/v1/places:searchNearby",
      { method: "POST", body: JSON.stringify(body) },
      SUMMARY_FIELDS.map((f) => `places.${f}`).join(","),
    );
    return (data.places ?? []).map(toSummary).filter((p): p is PlaceSummary => p !== null);
  }

  async search(query: string, near: LatLng | null, radiusMeters: number): Promise<PlaceSummary[]> {
    const body: Record<string, unknown> = { textQuery: query, pageSize: 20, regionCode: "IN" };
    if (near)
      body.locationBias = {
        circle: { center: { latitude: near.lat, longitude: near.lng }, radius: radiusMeters },
      };
    const data = await this.call<{ places?: RawPlace[] }>(
      "https://places.googleapis.com/v1/places:searchText",
      { method: "POST", body: JSON.stringify(body) },
      SUMMARY_FIELDS.map((f) => `places.${f}`).join(","),
    );
    return (data.places ?? []).map(toSummary).filter((p): p is PlaceSummary => p !== null);
  }

  async details(placeId: string): Promise<PlaceDetails> {
    if (!PLACE_ID.test(placeId)) throw new MapsError("Place not found.", 404);
    const raw = await this.call<RawPlace>(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
      { method: "GET" },
      DETAIL_FIELDS.join(","),
    );
    const s = toSummary(raw);
    if (!s) throw new MapsError("Place not found.", 404);
    return {
      ...s,
      weekdayHours: raw.regularOpeningHours?.weekdayDescriptions ?? [],
      businessStatus: raw.businessStatus ?? null,
    };
  }

  /** Short-lived Google photo URL (it carries no key); null when Google has none. */
  async photoUri(photoName: string, maxWidthPx: number): Promise<string | null> {
    if (!PHOTO_NAME.test(photoName)) throw new MapsError("Photo not found.", 404);
    const data = await this.call<{ photoUri?: string }>(
      `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=${maxWidthPx}&skipHttpRedirect=true`,
      { method: "GET" },
    );
    return typeof data.photoUri === "string" && data.photoUri.startsWith("https://") ? data.photoUri : null;
  }

  async route(
    origin: LatLng,
    destination: { placeId: string } | LatLng,
    mode: TravelMode,
  ): Promise<RouteSummary> {
    const dest =
      "placeId" in destination
        ? { placeId: destination.placeId }
        : { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } };
    const body: Record<string, unknown> = {
      origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
      destination: dest,
      travelMode: mode,
    };
    if (mode === "DRIVE" || mode === "TWO_WHEELER") body.routingPreference = "TRAFFIC_AWARE";
    const data = await this.call<{
      routes?: { distanceMeters?: number; duration?: string; polyline?: { encodedPolyline?: string } }[];
    }>(
      "https://routes.googleapis.com/directions/v2:computeRoutes",
      { method: "POST", body: JSON.stringify(body) },
      "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline",
    );
    const r = data.routes?.[0];
    if (!r) throw new MapsError("No route found to this place.", 404);
    return {
      distanceMeters: typeof r.distanceMeters === "number" ? r.distanceMeters : null,
      durationSeconds: parseDuration(r.duration),
      polyline: r.polyline?.encodedPolyline ?? null,
    };
  }
}

export const TRAVEL_MODES = ["DRIVE", "TWO_WHEELER", "WALK", "TRANSIT"] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];
