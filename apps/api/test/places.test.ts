import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { TokenVerifier } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import {
  GoogleMapsClient,
  isPublicMeetupPlace,
  parseDuration,
  toSummary,
  type FetchLike,
} from "../src/places/google.js";
import {
  placeErrorStatus,
  PlaceStoreError,
  type BookingPlaceStore,
  type ProposePlaceInput,
} from "../src/places/store.js";
import { MemoryProfileStore } from "../src/store.js";

const config = loadConfig({ NODE_ENV: "test" });
const verifier: TokenVerifier = async (t) => (t === "token-alice" ? { id: "alice" } : null);
const KEY = "AIzaTESTKEY-0123456789abcdefghijklmnop";
const BOOKING = "7f1d6c1e-8a59-4c47-9c7e-2b8a6f1d3e21";
const PLACE = "ChIJplaceAbcdef12345";

type Call = { url: string; init: RequestInit };
function fakeGoogle(handler: (url: string, body: unknown) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  const f: FetchLike = async (url, init = {}) => {
    calls.push({ url, init });
    const r = handler(url, init.body ? JSON.parse(String(init.body)) : null);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  };
  return { f, calls };
}

const cafe = {
  id: PLACE,
  displayName: { text: "Blue Tokai Coffee" },
  formattedAddress: "Hauz Khas Village, New Delhi",
  location: { latitude: 28.5541, longitude: 77.1945 },
  types: ["cafe", "food", "establishment"],
  primaryType: "cafe",
  rating: 4.5,
  userRatingCount: 1200,
  currentOpeningHours: { openNow: true },
  photos: [
    { name: `places/${PLACE}/photos/AbcdefPhoto123`, authorAttributions: [{ displayName: "A. Kumar" }] },
  ],
  googleMapsUri: "https://maps.google.com/?cid=1",
  businessStatus: "OPERATIONAL",
};
const hotel = {
  ...cafe,
  id: "ChIJhotelAbcdef12345",
  displayName: { text: "Hotel" },
  types: ["lodging", "restaurant"],
};

class FakeStore implements BookingPlaceStore {
  calls: ProposePlaceInput[] = [];
  constructor(private readonly err?: PlaceStoreError) {}
  async propose(i: ProposePlaceInput) {
    if (this.err) throw this.err;
    this.calls.push(i);
    return "proposal-1";
  }
}

function app(fetchImpl: FetchLike | null, store: BookingPlaceStore | null = new FakeStore()) {
  return createApp({
    config,
    verifyToken: verifier,
    storeFor: () => new MemoryProfileStore(),
    places: { maps: fetchImpl ? new GoogleMapsClient(KEY, fetchImpl) : null, storeFor: () => store },
  });
}
const auth = { Authorization: "Bearer token-alice" };

describe("public meetup places", () => {
  it("accepts cafes, parks and malls and refuses stays and homes", () => {
    expect(isPublicMeetupPlace(["cafe"])).toBe(true);
    expect(isPublicMeetupPlace(["park", "point_of_interest"])).toBe(true);
    expect(isPublicMeetupPlace(["lodging", "restaurant"])).toBe(false);
    expect(isPublicMeetupPlace(["street_address"])).toBe(false);
    expect(isPublicMeetupPlace(["premise", "cafe"])).toBe(false);
    expect(isPublicMeetupPlace(["point_of_interest"])).toBe(false);
  });
  it("keeps Google's fields and never fills in missing ones", () => {
    const s = toSummary({ id: PLACE, displayName: { text: "X" }, types: ["park"] })!;
    expect(s).toMatchObject({
      rating: null,
      ratingCount: null,
      openNow: null,
      location: null,
      photo: null,
      address: null,
    });
    expect(toSummary({ id: PLACE })).toBeNull();
    expect(parseDuration("754s")).toBe(754);
    expect(parseDuration("12.6s")).toBe(13);
    expect(parseDuration(undefined)).toBeNull();
  });
});

describe("places routes", () => {
  it("needs a signed-in member", async () => {
    const res = await request(app(fakeGoogle(() => ({ json: {} })).f)).get("/api/v1/places/config");
    expect(res.status).toBe(401);
  });
  it("says honestly when maps are not configured", async () => {
    const a = app(null);
    expect((await request(a).get("/api/v1/places/config").set(auth)).body).toMatchObject({ enabled: false });
    const res = await request(a)
      .post("/api/v1/places/nearby")
      .set(auth)
      .send({ center: { lat: 28.6, lng: 77.2 }, category: "cafes" });
    expect(res.status).toBe(503);
  });
  it("searches nearby with the server key, a field mask and the category's types, dropping private places", async () => {
    const g = fakeGoogle(() => ({ json: { places: [cafe, hotel] } }));
    const res = await request(app(g.f))
      .post("/api/v1/places/nearby")
      .set(auth)
      .send({ center: { lat: 28.6, lng: 77.2 }, radius: 2000, category: "cafes" });
    expect(res.status).toBe(200);
    expect(res.body.places.map((p: { name: string }) => p.name)).toEqual(["Blue Tokai Coffee"]);
    expect(res.body.places[0]).toMatchObject({
      rating: 4.5,
      openNow: true,
      location: { lat: 28.5541, lng: 77.1945 },
    });
    const h = g.calls[0].init.headers as Record<string, string>;
    expect(g.calls[0].url).toBe("https://places.googleapis.com/v1/places:searchNearby");
    expect(h["X-Goog-Api-Key"]).toBe(KEY);
    expect(h["X-Goog-FieldMask"]).toContain("places.displayName");
    const body = JSON.parse(String(g.calls[0].init.body));
    expect(body.includedTypes).toContain("coffee_shop");
    expect(body.locationRestriction.circle.radius).toBe(2000);
    expect(JSON.stringify(res.body)).not.toContain(KEY);
  });
  it("rejects bad coordinates, radii and categories", async () => {
    const a = app(fakeGoogle(() => ({ json: {} })).f);
    for (const body of [
      { center: { lat: 128, lng: 77 }, category: "cafes" },
      { center: { lat: 28, lng: 77 }, radius: 999_999, category: "cafes" },
      { center: { lat: 28, lng: 77 }, category: "hotels" },
      { center: { lat: 28, lng: 77 }, category: "cafes", extra: 1 },
    ]) {
      expect((await request(a).post("/api/v1/places/nearby").set(auth).send(body)).status).toBe(400);
    }
  });
  it("maps Google failures to clear errors without details", async () => {
    const limited = app(fakeGoogle(() => ({ status: 429, json: { error: { message: "quota key=..." } } })).f);
    const res = await request(limited).post("/api/v1/places/search").set(auth).send({ query: "cafe" });
    expect(res.status).toBe(429);
    expect(res.body.error).not.toContain("quota");
  });
  it("returns a route summary from the Routes API", async () => {
    const g = fakeGoogle(() => ({
      json: {
        routes: [{ distanceMeters: 4200, duration: "900s", polyline: { encodedPolyline: "_p~iF~ps|U" } }],
      },
    }));
    const res = await request(app(g.f))
      .post("/api/v1/places/route")
      .set(auth)
      .send({ origin: { lat: 28.6, lng: 77.2 }, placeId: PLACE, mode: "WALK" });
    expect(res.body.route).toEqual({ distanceMeters: 4200, durationSeconds: 900, polyline: "_p~iF~ps|U" });
    const body = JSON.parse(String(g.calls[0].init.body));
    expect(body.destination).toEqual({ placeId: PLACE });
    expect(body.routingPreference).toBeUndefined();
  });
  it("only hands out photo URLs for well-formed photo names", async () => {
    const g = fakeGoogle(() => ({ json: { photoUri: "https://lh3.googleusercontent.com/p/abc" } }));
    const a = app(g.f);
    expect(
      (
        await request(a)
          .post("/api/v1/places/photo")
          .set(auth)
          .send({ name: `places/${PLACE}/photos/AbcdefPhoto123` })
      ).body.uri,
    ).toBe("https://lh3.googleusercontent.com/p/abc");
    expect(
      (await request(a).post("/api/v1/places/photo").set(auth).send({ name: "../../v1/secrets" })).status,
    ).toBe(404);
  });
});

describe("booking meeting place", () => {
  it("saves Google's own name, address and coordinates, never the browser's", async () => {
    const store = new FakeStore();
    const g = fakeGoogle(() => ({ json: cafe }));
    const res = await request(app(g.f, store))
      .post(`/api/v1/bookings/${BOOKING}/place`)
      .set(auth)
      .send({ kind: "google_place", placeId: PLACE });
    expect(res.status).toBe(201);
    expect(store.calls[0]).toEqual({
      bookingId: BOOKING,
      kind: "google_place",
      placeId: PLACE,
      name: "Blue Tokai Coffee",
      address: "Hauz Khas Village, New Delhi",
      lat: 28.5541,
      lng: 77.1945,
      placeType: "cafe",
    });
  });
  it("refuses coordinates sent by a browser", async () => {
    const res = await request(app(fakeGoogle(() => ({ json: cafe })).f))
      .post(`/api/v1/bookings/${BOOKING}/place`)
      .set(auth)
      .send({ kind: "google_place", placeId: PLACE, lat: 1, lng: 2 });
    expect(res.status).toBe(400);
  });
  it("refuses hotels, homes and closed places", async () => {
    const a = app(
      fakeGoogle((url) => ({
        json: url.includes("hotel") ? hotel : { ...cafe, businessStatus: "CLOSED_PERMANENTLY" },
      })).f,
    );
    const r1 = await request(a)
      .post(`/api/v1/bookings/${BOOKING}/place`)
      .set(auth)
      .send({ kind: "google_place", placeId: "ChIJhotelAbcdef12345" });
    expect(r1.status).toBe(400);
    const r2 = await request(a)
      .post(`/api/v1/bookings/${BOOKING}/place`)
      .set(auth)
      .send({ kind: "google_place", placeId: PLACE });
    expect(r2.status).toBe(400);
  });
  it("saves typed places without coordinates", async () => {
    const store = new FakeStore();
    const res = await request(app(null, store))
      .post(`/api/v1/bookings/${BOOKING}/place`)
      .set(auth)
      .send({ kind: "custom", name: "Lodhi Garden, Gate 1", address: "Lodhi Road, New Delhi" });
    expect(res.status).toBe(201);
    expect(store.calls[0]).toMatchObject({ kind: "custom", lat: null, lng: null, placeId: null });
  });
  it("passes the database's participant and rule checks through", async () => {
    const a = app(
      fakeGoogle(() => ({ json: cafe })).f,
      new FakeStore(new PlaceStoreError("Booking not found.", 404)),
    );
    const res = await request(a)
      .post(`/api/v1/bookings/${BOOKING}/place`)
      .set(auth)
      .send({ kind: "google_place", placeId: PLACE });
    expect(res.status).toBe(404);
    expect(placeErrorStatus("42501")).toBe(404);
    expect(placeErrorStatus("P0001")).toBe(409);
    expect(placeErrorStatus("23514")).toBe(400);
    expect(placeErrorStatus("XX000")).toBe(503);
  });
  it("answers 503 when meeting places are not configured", async () => {
    const res = await request(app(null, null))
      .post(`/api/v1/bookings/${BOOKING}/place`)
      .set(auth)
      .send({ kind: "custom", name: "Park", address: "Delhi" });
    expect(res.status).toBe(503);
  });
  it("rejects malformed booking ids", async () => {
    const res = await request(app(null))
      .post(`/api/v1/bookings/not-a-uuid/place`)
      .set(auth)
      .send({ kind: "custom", name: "Park", address: "Delhi" });
    expect(res.status).toBe(400);
  });
  it("refuses typed home addresses", async () => {
    const store = new FakeStore();
    for (const body of [
      { kind: "custom", name: "My place", address: "Flat 302, Saket, New Delhi" },
      { kind: "custom", name: "Home", address: "Sector 21, 110075" },
      { kind: "custom", name: "House #12", address: "Indiranagar" },
    ]) {
      const res = await request(app(null, store))
        .post(`/api/v1/bookings/${BOOKING}/place`)
        .set(auth)
        .send(body);
      expect(res.status).toBe(400);
    }
    expect(store.calls).toHaveLength(0);
  });
});

describe("map cost limits", () => {
  it("limits each member, not each IP address", async () => {
    const g = fakeGoogle(() => ({ json: { places: [] } }));
    const a = createApp({
      config,
      verifyToken: async (t) => (t === "a" ? { id: "member-a" } : t === "b" ? { id: "member-b" } : null),
      storeFor: () => new MemoryProfileStore(),
      places: { maps: new GoogleMapsClient(KEY, g.f), storeFor: () => null },
    });
    const send = (t: string) =>
      request(a)
        .post("/api/v1/places/search")
        .set({ Authorization: `Bearer ${t}` })
        .send({ query: "cafe" });
    for (let i = 0; i < 40; i++) expect((await send("a")).status).toBe(200);
    expect((await send("a")).status).toBe(429);
    expect((await send("b")).status).toBe(200);
  });
});
