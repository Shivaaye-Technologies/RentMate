/**
 * Privacy-safe "around you" view. The server only gives each person a coarse distance (distance_km bucket), never
 * a position or direction, so the radar places people on rings by distance range and spreads them around the ring
 * at an angle derived from their id. The angle carries no information about where they are; the screen says so.
 */
import type { Person } from "./people";

export const RANGES = [
  { max: 1, label: "Under 1 km" },
  { max: 2, label: "1–2 km" },
  { max: 5, label: "2–5 km" },
  { max: 10, label: "5–10 km" },
  { max: 20, label: "10–20 km" },
  { max: Infinity, label: "20+ km" },
] as const;

/** A rounded range such as "2–5 km"; null when the person shares no area. */
export function distanceRange(km: number | null): string | null {
  if (km === null || !Number.isFinite(km) || km < 0) return null;
  return RANGES.find((r) => km < r.max || (r.max === Infinity && km >= 20))!.label;
}

/** Ring index (0 = closest) for a distance, or null when unknown. */
export function ringIndex(km: number | null): number | null {
  if (km === null || !Number.isFinite(km) || km < 0) return null;
  const i = RANGES.findIndex((r) => km < r.max);
  return i === -1 ? RANGES.length - 1 : i;
}

/** Stable pseudo-angle in radians from an id (FNV-1a). Not a direction. */
export function angleFor(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ((h % 3600) / 3600) * 2 * Math.PI;
}

/** Position on a square radar of `size` px; rings are evenly spaced so near people are not crushed together. */
export function radarPoint(
  id: string,
  km: number | null,
  size: number,
  rings = 4,
): { x: number; y: number } | null {
  const ring = ringIndex(km);
  if (ring === null) return null;
  const r = ((Math.min(ring, rings - 1) + 0.6) / rings) * (size / 2 - 22);
  const a = angleFor(id);
  return { x: size / 2 + r * Math.cos(a), y: size / 2 + r * Math.sin(a) };
}

export type NearbyFilters = {
  interest: string | null;
  verifiedOnly: boolean;
  lookingFor: Person["lookingFor"] | null;
};

export function applyFilters(people: Person[], f: NearbyFilters): Person[] {
  return people.filter(
    (p) =>
      (!f.interest || p.interests.includes(f.interest)) &&
      (!f.verifiedOnly || p.verified) &&
      (!f.lookingFor || p.lookingFor === f.lookingFor),
  );
}

/** The most common interests among these people, for filter chips (real data only). */
export function topInterests(people: Person[], n = 8): string[] {
  const count = new Map<string, number>();
  for (const p of people) for (const i of p.interests) count.set(i, (count.get(i) ?? 0) + 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([k]) => k);
}

/** "Active now" only when the server says so; there is no "recently active" data, so nothing else is claimed. */
export const presenceLabel = (p: Pick<Person, "online">): string | null => (p.online ? "Active now" : null);
