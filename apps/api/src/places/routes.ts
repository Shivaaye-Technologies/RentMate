import express, { type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import {
  CATEGORY_TYPES,
  isPublicMeetupPlace,
  MapsError,
  PHOTO_NAME,
  PLACE_ID,
  TRAVEL_MODES,
  type GoogleMapsClient,
} from "./google.js";
import { PlaceStoreError, type BookingPlaceStore } from "./store.js";

export interface PlacesDeps {
  maps: GoogleMapsClient | null;
  /** Null when the 'places' database secret is not configured. */
  storeFor: (req: Request) => BookingPlaceStore | null;
}

// Coordinates arrive in POST bodies, never in URLs, so they do not end up in access logs. Nothing here stores them.
const Lat = z.number().finite().min(-90).max(90);
const Lng = z.number().finite().min(-180).max(180);
const Point = z.object({ lat: Lat, lng: Lng }).strict();
const Radius = z.number().int().min(200).max(20_000);

const NearbyInput = z
  .object({
    center: Point,
    radius: Radius.default(3000),
    category: z.enum(Object.keys(CATEGORY_TYPES) as [keyof typeof CATEGORY_TYPES]),
  })
  .strict();
const SearchInput = z
  .object({
    query: z.string().trim().min(2).max(120),
    near: Point.nullable().default(null),
    radius: Radius.default(10_000),
  })
  .strict();
const RouteInput = z
  .object({
    origin: Point,
    placeId: z.string().regex(PLACE_ID).optional(),
    destination: Point.optional(),
    mode: z.enum(TRAVEL_MODES).default("DRIVE"),
  })
  .strict()
  .refine((v) => (v.placeId ? 1 : 0) + (v.destination ? 1 : 0) === 1, "Give a place or a destination");
const PhotoInput = z
  .object({ name: z.string().regex(PHOTO_NAME), width: z.number().int().min(80).max(1200).default(480) })
  .strict();
const PlaceInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("google_place"), placeId: z.string().regex(PLACE_ID) }).strict(),
  z
    .object({
      kind: z.literal("custom"),
      name: z.string().trim().min(2).max(160),
      address: z.string().trim().min(2).max(300),
    })
    .strict(),
]);
const BookingId = z.string().uuid();

/** Same rule as the web form (apps/web/src/market/marketText.ts looksLikeAddress): typed places must not be homes. */
export function looksLikeHomeAddress(text: string): boolean {
  return /(\b(flat|house|h\.? ?no|plot|apt|apartment|room no|floor|pin ?code|pincode)\b|\b\d{6}\b|#\s*\d)/i.test(
    text,
  );
}

/**
 * Per-member limits (not per IP, so members behind one mobile carrier NAT do not share a bucket). Google bills every
 * call: a minute burst limit plus a daily cap per member. In-memory per instance; set per-API daily quotas in Google
 * Cloud as the hard ceiling.
 */
const memberKey = (req: Request) => req.user?.id ?? req.ip ?? "anonymous";
const perMinute = (limit: number) =>
  rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: memberKey,
  });
const perDay = (limit: number) =>
  rateLimit({
    windowMs: 24 * 60 * 60_000,
    limit,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: memberKey,
    message: { error: "Daily map limit reached. Try again tomorrow." },
  });

function fail(res: Response, err: unknown) {
  if (err instanceof MapsError || err instanceof PlaceStoreError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  res.status(503).json({ error: "Maps are unavailable right now. Try again." });
}

/** Places (New) and Routes, proxied so the Google key never reaches a browser. Authenticated callers only. */
export function placesRouter(deps: PlacesDeps) {
  const router = express.Router();
  // Every call is billed by Google: keep each member to a sensible pace and a daily ceiling.
  router.use(perMinute(40));
  router.use(perDay(600));

  router.get("/config", (_req, res) => {
    res.json({ enabled: deps.maps !== null, categories: Object.keys(CATEGORY_TYPES) });
  });

  router.use((req, res, next) => {
    if (req.path === "/config") return next();
    if (!deps.maps) {
      res.status(503).json({ error: "Maps are not configured yet." });
      return;
    }
    next();
  });

  router.post("/nearby", async (req, res) => {
    const p = NearbyInput.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "Invalid nearby search." });
    try {
      const places = await deps.maps!.nearby(p.data.center, p.data.radius, p.data.category);
      res
        .set("Cache-Control", "no-store")
        .json({ places: places.filter((x) => isPublicMeetupPlace(x.types)) });
    } catch (e) {
      fail(res, e);
    }
  });

  router.post("/search", async (req, res) => {
    const p = SearchInput.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "Type at least 2 characters." });
    try {
      const places = await deps.maps!.search(p.data.query, p.data.near, p.data.radius);
      // Areas (for a manual location) and public places come back; homes and stays never do.
      res.set("Cache-Control", "no-store").json({
        places: places
          .filter((x) => isPublicMeetupPlace(x.types) || isArea(x.types))
          .map((x) => ({ ...x, meetup: isPublicMeetupPlace(x.types) })),
      });
    } catch (e) {
      fail(res, e);
    }
  });

  router.get("/details/:id", async (req, res) => {
    if (!PLACE_ID.test(req.params.id)) return res.status(404).json({ error: "Place not found." });
    try {
      const d = await deps.maps!.details(req.params.id);
      res.set("Cache-Control", "no-store").json({ place: { ...d, meetup: isPublicMeetupPlace(d.types) } });
    } catch (e) {
      fail(res, e);
    }
  });

  router.post("/photo", async (req, res) => {
    const p = PhotoInput.safeParse(req.body);
    if (!p.success) return res.status(404).json({ error: "Photo not found." });
    try {
      res
        .set("Cache-Control", "no-store")
        .json({ uri: await deps.maps!.photoUri(p.data.name, p.data.width) });
    } catch (e) {
      fail(res, e);
    }
  });

  router.post("/route", async (req, res) => {
    const p = RouteInput.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "Invalid route request." });
    try {
      const dest = p.data.placeId ? { placeId: p.data.placeId } : p.data.destination!;
      res
        .set("Cache-Control", "no-store")
        .json({ route: await deps.maps!.route(p.data.origin, dest, p.data.mode) });
    } catch (e) {
      fail(res, e);
    }
  });

  return router;
}

const AREA_TYPES = new Set([
  "locality",
  "sublocality",
  "sublocality_level_1",
  "neighborhood",
  "administrative_area_level_3",
]);
export function isArea(types: readonly string[]): boolean {
  return types.some((t) => AREA_TYPES.has(t));
}

/**
 * POST /bookings/:id/place. A Google place is looked up with Google here, on the server, and only Google's own name,
 * address, coordinates and type are saved; the browser sends nothing but the place ID. Typed places carry no
 * coordinates. The database then checks the caller is a participant and applies the change rules.
 */
export function bookingPlaceRouter(deps: PlacesDeps) {
  const router = express.Router();
  router.use(perMinute(20));
  router.use(perDay(100));
  router.post("/:id/place", async (req, res) => {
    const id = BookingId.safeParse(req.params.id);
    const p = PlaceInput.safeParse(req.body);
    if (!id.success || !p.success) return res.status(400).json({ error: "Invalid meeting place." });
    const store = deps.storeFor(req);
    if (!store) return res.status(503).json({ error: "Meeting places are not configured yet." });
    try {
      if (p.data.kind === "custom") {
        if (looksLikeHomeAddress(`${p.data.name} ${p.data.address}`)) {
          return res
            .status(400)
            .json({ error: "Meeting places must be public places, never a home address." });
        }
        const proposal = await store.propose({
          bookingId: id.data,
          kind: "custom",
          placeId: null,
          name: p.data.name,
          address: p.data.address,
          lat: null,
          lng: null,
          placeType: null,
        });
        return res.status(201).json({ proposal });
      }
      if (!deps.maps) return res.status(503).json({ error: "Maps are not configured yet." });
      const place = await deps.maps.details(p.data.placeId);
      if (!isPublicMeetupPlace(place.types)) {
        return res
          .status(400)
          .json({ error: "Choose a public place such as a cafe, restaurant, mall or park." });
      }
      if (place.businessStatus && place.businessStatus !== "OPERATIONAL") {
        return res.status(400).json({ error: "This place is closed. Choose another one." });
      }
      const proposal = await store.propose({
        bookingId: id.data,
        kind: "google_place",
        placeId: place.id,
        name: place.name.slice(0, 160),
        address: place.address?.slice(0, 300) ?? null,
        lat: place.location?.lat ?? null,
        lng: place.location?.lng ?? null,
        placeType: place.primaryType,
      });
      res.status(201).json({ proposal });
    } catch (e) {
      fail(res, e);
    }
  });
  return router;
}
