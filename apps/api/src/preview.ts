/**
 * Nearby and Vibes previews, decided on the server (Round 5.1). A free member sees at most FREE_PREVIEW_LIMIT people
 * per Nearby ring or Vibe; a subscriber (verified by the database, never by the client) sees everyone. Hidden people
 * are never sent: the response carries only the visible ones and how many more a subscription would show.
 */
import { INTEREST_CATEGORIES, interestKey } from "./interests.js";

export const FREE_PREVIEW_LIMIT = 6;
const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;

export type Ring = "2" | "5" | "10" | "all";
export const RINGS: Record<Ring, number> = { "2": 2, "5": 5, "10": 10, all: Infinity };

export interface PreviewPerson {
  id: string;
  interests: string[];
  distanceKm: number | null;
  joinedAt: string | null;
  city: string | null;
}

/** What this member may see, and how many more a subscription would unlock. */
export function capFor<T>(items: T[], subscriber: boolean, limit = FREE_PREVIEW_LIMIT) {
  if (subscriber || items.length <= limit) return { visible: items, locked: 0 };
  return { visible: items.slice(0, limit), locked: items.length - limit };
}

/** People within the ring, nearest first; "all" also includes people whose distance is hidden. */
export function nearbyFor<T extends PreviewPerson>(people: T[], ring: Ring): T[] {
  const max = RINGS[ring];
  return people
    .filter((p) => (max === Infinity ? true : p.distanceKm !== null && p.distanceKm <= max))
    .sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999));
}

/** Same groups as the app shows (titles and art stay in the app, keyed by `key`). */
export const VIBE_GROUPS: { key: string; categories: string[] }[] = [
  { key: "cinema", categories: ["Movies and TV"] },
  { key: "food", categories: ["Food and drinks"] },
  { key: "sport", categories: ["Sport and fitness"] },
  { key: "art", categories: ["Art and creativity"] },
  { key: "music", categories: ["Music"] },
  { key: "explore", categories: ["Travel", "Outdoors"] },
];

const keysFor = (names: string[]) =>
  new Set(
    INTEREST_CATEGORIES.filter((c) => names.includes(c.name)).flatMap((c) =>
      c.items.map((i) => interestKey(i)),
    ),
  );

/** Vibe membership, in display order. Empty groups are left out. */
export function vibesFor<T extends PreviewPerson>(
  people: T[],
  me: { city: string | null },
  now = Date.now(),
): { key: string; people: T[] }[] {
  const out: { key: string; people: T[] }[] = [];
  const city = me.city?.trim().toLowerCase() || null;
  if (city) out.push({ key: "local", people: people.filter((p) => p.city?.trim().toLowerCase() === city) });
  out.push({ key: "nearby", people: people.filter((p) => p.distanceKm !== null && p.distanceKm <= 10) });
  out.push({
    key: "new",
    people: people.filter((p) => {
      const t = p.joinedAt ? Date.parse(p.joinedAt) : NaN;
      return Number.isFinite(t) && now - t <= NEW_FOR_MS;
    }),
  });
  for (const g of VIBE_GROUPS) {
    const set = keysFor(g.categories);
    out.push({ key: g.key, people: people.filter((p) => p.interests.some((i) => set.has(interestKey(i)))) });
  }
  return out.filter((v) => v.people.length > 0);
}
