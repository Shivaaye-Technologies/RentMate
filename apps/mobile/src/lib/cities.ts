/**
 * Launch cities. Members pick an area instead of sharing GPS: the app never asks for location permission. The
 * stored point is the area's centre rounded to 2 decimals (about 1 km), so nobody's real position is ever kept.
 */
export type Area = { name: string; lat: number; lng: number };
export type LaunchCity = { city: "Delhi" | "Bengaluru"; areas: Area[] };

export const LAUNCH_CITIES: LaunchCity[] = [
  {
    city: "Delhi",
    areas: [
      { name: "Connaught Place", lat: 28.63, lng: 77.22 },
      { name: "Hauz Khas", lat: 28.55, lng: 77.2 },
      { name: "Saket", lat: 28.52, lng: 77.21 },
      { name: "Lajpat Nagar", lat: 28.57, lng: 77.24 },
      { name: "Karol Bagh", lat: 28.65, lng: 77.19 },
      { name: "Rajouri Garden", lat: 28.65, lng: 77.12 },
      { name: "Vasant Kunj", lat: 28.52, lng: 77.16 },
      { name: "Dwarka", lat: 28.59, lng: 77.05 },
    ],
  },
  {
    city: "Bengaluru",
    areas: [
      { name: "Indiranagar", lat: 12.97, lng: 77.64 },
      { name: "Koramangala", lat: 12.93, lng: 77.62 },
      { name: "MG Road", lat: 12.98, lng: 77.61 },
      { name: "HSR Layout", lat: 12.91, lng: 77.64 },
      { name: "Jayanagar", lat: 12.93, lng: 77.58 },
      { name: "Malleshwaram", lat: 13.0, lng: 77.57 },
      { name: "Whitefield", lat: 12.97, lng: 77.75 },
      { name: "Electronic City", lat: 12.84, lng: 77.66 },
    ],
  },
];

/** Rounds to the 2-decimal grid the database stores (numeric(5,2)). */
export const coarse = (v: number) => Math.round(v * 100) / 100;

/** The profile update for showing yourself in an area, or for hiding your location entirely. */
export function locationUpdate(choice: { city: LaunchCity["city"]; area: string } | null): {
  lat: number | null;
  lng: number | null;
  city?: string;
} {
  if (!choice) return { lat: null, lng: null };
  const a = LAUNCH_CITIES.find((c) => c.city === choice.city)?.areas.find((x) => x.name === choice.area);
  if (!a) throw new Error("Pick an area from the list.");
  return { lat: coarse(a.lat), lng: coarse(a.lng), city: choice.city };
}

/** The area a stored point belongs to, if it is one of ours. */
export function areaFor(lat: number | null, lng: number | null): { city: string; area: string } | null {
  if (lat == null || lng == null) return null;
  for (const c of LAUNCH_CITIES)
    for (const a of c.areas)
      if (coarse(a.lat) === coarse(Number(lat)) && coarse(a.lng) === coarse(Number(lng)))
        return { city: c.city, area: a.name };
  return null;
}

/**
 * Your saved area, from get_my_profile. Resolves null only when the profile really has no location (hidden), and
 * throws when it could not be loaded, so a network or server error is never shown as "your location is hidden".
 */
export async function loadMyArea(
  load: () => Promise<{ lat: number | null; lng: number | null } | null>,
): Promise<{ city: string; area: string } | null> {
  const row = await load();
  if (!row) throw new Error("We couldn't load your profile. Check your connection and try again.");
  if (row.lat == null || row.lng == null) return null;
  return areaFor(row.lat, row.lng) ?? { city: "", area: "Approximate location" };
}
