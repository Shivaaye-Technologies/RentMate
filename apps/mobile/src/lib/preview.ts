/**
 * Nearby and Vibes as the server sends them (GET /api/v1/people/nearby and /people/vibes). The server decides who
 * is visible: free members get at most 6 people per ring or Vibe, subscribers everyone, and people beyond the limit
 * are never sent. The app only shows what it receives and the locked count.
 */
import { personFromApi, vibeMeta, type Person, type Vibe } from "./people";

export type NearbyResult = { people: Person[]; locked: number; withDistance: number; feedCount: number };

const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const list = (v: unknown) => (Array.isArray(v) ? v : []);

/** Home / Discover (GET /api/v1/matches): free members get 6 per load; `locked` counts the people held back. */
export function parseFeed(body: unknown): { people: Person[]; locked: number } {
  const b = (body ?? {}) as Record<string, unknown>;
  return {
    people: list(b.matches).map((p) => personFromApi(p as Record<string, unknown>)),
    locked: count(b.locked),
  };
}

export function parseNearby(body: unknown): NearbyResult {
  const b = (body ?? {}) as Record<string, unknown>;
  return {
    people: list(b.people).map((p) => personFromApi(p as Record<string, unknown>)),
    locked: count(b.locked),
    withDistance: count(b.withDistance),
    feedCount: count(b.feedCount),
  };
}

export function parseVibes(
  body: unknown,
  me: { interests: string[]; city: string | null },
): { vibes: Vibe[]; feedCount: number } {
  const b = (body ?? {}) as Record<string, unknown>;
  const vibes: Vibe[] = [];
  for (const raw of list(b.vibes)) {
    const v = (raw ?? {}) as Record<string, unknown>;
    const meta = typeof v.key === "string" ? vibeMeta(v.key, me) : null;
    const people = list(v.people).map((p) => personFromApi(p as Record<string, unknown>));
    if (!meta || people.length === 0) continue;
    vibes.push({ ...meta, people, locked: count(v.locked) });
  }
  return { vibes, feedCount: count(b.feedCount) };
}

/** Everyone in a Vibe, shown and locked, for the card's count. */
export const vibeTotal = (v: Pick<Vibe, "people" | "locked">) => v.people.length + (v.locked ?? 0);
