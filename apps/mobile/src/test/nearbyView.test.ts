import { describe, expect, it } from "vitest";
import {
  applyFilters,
  angleFor,
  distanceRange,
  presenceLabel,
  radarPoint,
  ringIndex,
  topInterests,
} from "../lib/nearbyView";
import type { Person } from "../lib/people";

const person = (id: string, over: Partial<Person> = {}): Person => ({
  id,
  displayName: id,
  age: 25,
  bio: "",
  interests: [],
  sharedInterests: [],
  lookingFor: "friendship",
  photoPath: null,
  photos: [],
  verified: false,
  online: false,
  distanceKm: null,
  joinedAt: null,
  details: {} as Person["details"],
  ...over,
});

describe("nearby view privacy", () => {
  it("shows only rounded distance ranges", () => {
    expect(distanceRange(0.4)).toBe("Under 1 km");
    expect(distanceRange(1.6)).toBe("1–2 km");
    expect(distanceRange(3)).toBe("2–5 km");
    expect(distanceRange(9.9)).toBe("5–10 km");
    expect(distanceRange(15)).toBe("10–20 km");
    expect(distanceRange(80)).toBe("20+ km");
    expect(distanceRange(null)).toBeNull();
    expect(distanceRange(Number.NaN)).toBeNull();
  });
  it("people without a shared area are not placed on the radar", () => {
    expect(radarPoint("a", null, 300)).toBeNull();
    expect(ringIndex(-1)).toBeNull();
  });
  it("places people by distance range only; the angle is stable and independent of location", () => {
    const near = radarPoint("same", 0.5, 300)!;
    const far = radarPoint("same", 9, 300)!;
    const d = (p: { x: number; y: number }) => Math.hypot(p.x - 150, p.y - 150);
    expect(d(near)).toBeLessThan(d(far));
    expect(angleFor("same")).toBe(angleFor("same"));
    // Two people in the same range get the same radius regardless of their actual km value.
    expect(d(radarPoint("x", 2.1, 300)!)).toBeCloseTo(d(radarPoint("y", 4.9, 300)!));
  });
  it("filters by interest, verified and looking-for using real fields only", () => {
    const ps = [
      person("a", { interests: ["music"], verified: true }),
      person("b", { interests: ["music", "chess"], lookingFor: "relationship" }),
      person("c", { interests: ["chess"] }),
    ];
    expect(
      applyFilters(ps, { interest: "music", verifiedOnly: false, lookingFor: null }).map((p) => p.id),
    ).toEqual(["a", "b"]);
    expect(
      applyFilters(ps, { interest: null, verifiedOnly: true, lookingFor: null }).map((p) => p.id),
    ).toEqual(["a"]);
    expect(
      applyFilters(ps, { interest: null, verifiedOnly: false, lookingFor: "relationship" }).map((p) => p.id),
    ).toEqual(["b"]);
    expect(topInterests(ps)).toEqual(["chess", "music"]);
  });
  it("claims 'Active now' only from the server flag", () => {
    expect(presenceLabel({ online: true })).toBe("Active now");
    expect(presenceLabel({ online: false })).toBeNull();
  });
});
