import { describe, expect, it } from "vitest";
import { LAUNCH_CITIES, areaFor, coarse, locationUpdate } from "../lib/cities";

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
