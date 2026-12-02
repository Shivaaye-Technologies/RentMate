import { describe, expect, it, vi } from "vitest";

vi.mock("../supabase", () => ({ supabase: {} }));

import { canChangePlace, canShowLive, placeStatusLabel } from "./BookingMeetingMap";
import { safeExternalUrl } from "./GoogleAttribution";
import { choiceLabel, choicePayload } from "./BookingLocationPicker";
import { browserMapsKey, loadGoogleMaps } from "./googleLoader";
import {
  categoryLabel,
  decodePolyline,
  formatDistance,
  formatDuration,
  googleMapsDirectionsUrl,
  haversineKm,
  mapsCall,
  MapsApiError,
  type Place,
} from "./mapsApi";

const cafe: Place = {
  id: "ChIJplaceAbcdef12345",
  name: "Blue Tokai Coffee",
  address: "Hauz Khas Village, New Delhi",
  location: { lat: 28.5541, lng: 77.1945 },
  types: ["cafe"],
  primaryType: "cafe",
  rating: null,
  ratingCount: null,
  openNow: null,
  photo: null,
  mapsUri: null,
};

describe("Google Maps handoff", () => {
  it("builds an official directions link with the place ID and travel mode", () => {
    const u = new URL(
      googleMapsDirectionsUrl({ placeId: cafe.id, name: cafe.name, location: cafe.location }, "WALK"),
    );
    expect(u.origin + u.pathname).toBe("https://www.google.com/maps/dir/");
    expect(u.searchParams.get("api")).toBe("1");
    expect(u.searchParams.get("destination")).toBe("28.5541,77.1945");
    expect(u.searchParams.get("destination_place_id")).toBe(cafe.id);
    expect(u.searchParams.get("travelmode")).toBe("walking");
  });
  it("uses the typed name and area for typed places", () => {
    const u = new URL(
      googleMapsDirectionsUrl({ name: "Lodhi Garden, Gate 1", address: "Lodhi Road, New Delhi" }),
    );
    expect(u.searchParams.get("destination")).toBe("Lodhi Garden, Gate 1, Lodhi Road, New Delhi");
    expect(u.searchParams.has("destination_place_id")).toBe(false);
  });
});

describe("route and distance helpers", () => {
  it("decodes Google's reference polyline", () => {
    expect(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@")).toEqual([
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 },
    ]);
  });
  it("formats distances and durations, and leaves missing values missing", () => {
    expect(formatDistance(850)).toBe("850 m");
    expect(formatDistance(4200)).toBe("4.2 km");
    expect(formatDistance(23_400)).toBe("23 km");
    expect(formatDistance(null)).toBeNull();
    expect(formatDuration(900)).toBe("15 min");
    expect(formatDuration(3900)).toBe("1 h 5 min");
    expect(formatDuration(null)).toBeNull();
  });
  it("measures straight-line distance", () => {
    const km = haversineKm({ lat: 28.6315, lng: 77.2167 }, { lat: 28.5245, lng: 77.1855 });
    expect(km).toBeGreaterThan(11);
    expect(km).toBeLessThan(13);
  });
  it("labels categories", () => {
    expect(categoryLabel(["park"])).toBe("Park");
    expect(categoryLabel(["shopping_mall"])).toBe("Shopping");
    expect(categoryLabel(["point_of_interest"])).toBe("Place");
  });
});

describe("maps API client", () => {
  it("sends coordinates in the body with the member's session, never a Google key", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ places: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    await mapsCall(
      "/places/nearby",
      { body: { center: { lat: 28.6, lng: 77.2 } } },
      f,
      "https://api.test",
      async () => "jwt",
    );
    expect(calls[0].url).toBe("https://api.test/api/v1/places/nearby");
    expect(calls[0].url).not.toContain("28.6");
    expect(calls[0].init.method).toBe("POST");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer jwt");
    expect(JSON.stringify(calls[0].init)).not.toMatch(/key=|AIza/);
  });
  it("turns server errors into readable messages", async () => {
    const f = (async () =>
      new Response(JSON.stringify({ error: "Maps are not configured yet." }), {
        status: 503,
      })) as unknown as typeof fetch;
    await expect(
      mapsCall("/places/config", {}, f, "https://api.test", async () => "jwt"),
    ).rejects.toMatchObject({
      message: "Maps are not configured yet.",
      status: 503,
    });
    const offline = (async () => {
      throw new TypeError("network");
    }) as unknown as typeof fetch;
    await expect(
      mapsCall("/places/config", {}, offline, "https://api.test", async () => "jwt"),
    ).rejects.toBeInstanceOf(MapsApiError);
  });
});

describe("booking places", () => {
  it("sends only the Google place ID for a Google place", () => {
    expect(choicePayload({ kind: "google_place", place: cafe })).toEqual({
      kind: "google_place",
      placeId: cafe.id,
    });
    expect(choicePayload({ kind: "custom", name: " Lodhi Garden ", address: " Lodhi Road " })).toEqual({
      kind: "custom",
      name: "Lodhi Garden",
      address: "Lodhi Road",
    });
    expect(choiceLabel({ kind: "google_place", place: cafe })).toBe(
      "Blue Tokai Coffee, Hauz Khas Village, New Delhi",
    );
  });
  it("allows place changes only before an open booking starts", () => {
    const now = Date.parse("2026-12-10T10:00:00Z");
    expect(canChangePlace({ status: "accepted", starts_at: "2026-12-10T12:00:00Z" }, now)).toBe(true);
    expect(canChangePlace({ status: "requested", starts_at: "2026-12-10T12:00:00Z" }, now)).toBe(true);
    expect(canChangePlace({ status: "accepted", starts_at: "2026-12-10T09:00:00Z" }, now)).toBe(false);
    expect(canChangePlace({ status: "completed", starts_at: "2026-12-11T09:00:00Z" }, now)).toBe(false);
  });
  it("tells both participants whether the place is confirmed", () => {
    expect(
      placeStatusLabel({ meeting_place_name: "Cafe", meeting_place_confirmed_at: "2026-12-01T00:00:00Z" }),
    ).toBe("Confirmed meeting place");
    expect(placeStatusLabel({ meeting_place_name: "Cafe", meeting_place_confirmed_at: null })).toMatch(
      /^Proposed/,
    );
    expect(placeStatusLabel({ meeting_place_name: null, meeting_place_confirmed_at: null })).toBeNull();
  });
});

describe("Maps JavaScript loader", () => {
  it("does nothing without a browser key", async () => {
    expect(browserMapsKey({ VITE_GOOGLE_MAPS_BROWSER_KEY: "  " } as ImportMetaEnv)).toBeNull();
    expect(browserMapsKey({ VITE_GOOGLE_MAPS_BROWSER_KEY: "abc" } as ImportMetaEnv)).toBe("abc");
    await expect(loadGoogleMaps(null)).resolves.toBeNull();
  });
});

describe("review fixes", () => {
  it("opens only https links from Google content", () => {
    expect(safeExternalUrl("https://maps.google.com/maps/contrib/123")).toBe(
      "https://maps.google.com/maps/contrib/123",
    );
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("http://example.com")).toBeNull();
    expect(safeExternalUrl("not a url")).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
  });
  it("re-reads a Google place only for open, unfinished bookings", () => {
    const now = Date.parse("2026-12-10T10:00:00Z");
    expect(canShowLive({ status: "accepted", ends_at: "2026-12-10T12:00:00Z" }, now)).toBe(true);
    expect(canShowLive({ status: "completed", ends_at: "2026-12-10T12:00:00Z" }, now)).toBe(false);
    expect(canShowLive({ status: "accepted", ends_at: "2026-12-10T09:00:00Z" }, now)).toBe(false);
  });
});
