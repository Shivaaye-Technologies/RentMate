import { describe, expect, it } from "vitest";
import { LAUNCH_CITIES, areaFor, coarse, loadMyArea, locationUpdate } from "../lib/cities";

describe("launch cities and coarse location", () => {
  it("launches in Delhi and Bengaluru only", () => {
    expect(LAUNCH_CITIES.map((c) => c.city)).toEqual(["Delhi", "Bengaluru"]);
  });
  it("stores only 2-decimal area centres, inside each city", () => {
    for (const c of LAUNCH_CITIES)
      for (const a of c.areas) {
        expect(coarse(a.lat)).toBe(a.lat);
        expect(coarse(a.lng)).toBe(a.lng);
        if (c.city === "Delhi") expect(a.lat).toBeGreaterThan(28.4);
        else expect(a.lat).toBeLessThan(13.2);
      }
  });
  it("builds the update for showing and hiding", () => {
    expect(locationUpdate({ city: "Bengaluru", area: "Indiranagar" })).toEqual({
      lat: 12.97,
      lng: 77.64,
      city: "Bengaluru",
    });
    expect(locationUpdate(null)).toEqual({ lat: null, lng: null });
    expect(() => locationUpdate({ city: "Delhi", area: "Indiranagar" })).toThrow();
  });
  it("recognises a stored area and ignores anything else", () => {
    expect(areaFor(28.63, 77.22)).toEqual({ city: "Delhi", area: "Connaught Place" });
    expect(areaFor(null, null)).toBeNull();
    expect(areaFor(19.07, 72.87)).toBeNull();
  });
});

// Regression (Round 5.1): a failed profile load is an error, never "your location is hidden".
describe("loading your saved area", () => {
  const saket = LAUNCH_CITIES[0].areas[0];
  it("is null only when the profile really has no location", async () => {
    await expect(loadMyArea(async () => ({ lat: null, lng: null }))).resolves.toBeNull();
    await expect(loadMyArea(async () => ({ lat: saket.lat, lng: saket.lng }))).resolves.toEqual({
      city: LAUNCH_CITIES[0].city,
      area: saket.name,
    });
  });
  it("throws when the profile could not be loaded", async () => {
    await expect(
      loadMyArea(async () => {
        throw new Error("We couldn't load your profile. Check your connection and try again.");
      }),
    ).rejects.toThrow(/couldn't load your profile/);
    await expect(loadMyArea(async () => null)).rejects.toThrow(/couldn't load your profile/);
  });
});
