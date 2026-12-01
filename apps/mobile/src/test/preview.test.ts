// Regression (Round 5.1): Nearby and Vibes show exactly what the server sends; the app no longer slices lists itself.
import { describe, expect, it } from "vitest";
import { parseFeed, parseNearby, parseVibes, vibeTotal } from "../lib/preview";

const person = (id: string) => ({ id, displayName: id, age: 30, interests: [], lookingFor: "friendship" });

describe("server previews", () => {
  it("keeps the server's people and locked count", () => {
    const r = parseNearby({ people: [person("a"), person("b")], locked: 4, withDistance: 6, feedCount: 9 });
    expect(r.people.map((p) => p.id)).toEqual(["a", "b"]);
    expect(r).toMatchObject({ locked: 4, withDistance: 6, feedCount: 9 });
    expect(parseNearby({ people: "x", locked: -3 })).toEqual({
      people: [],
      locked: 0,
      withDistance: 0,
      feedCount: 0,
    });
  });

  it("titles Vibes from the server's keys and drops unknown or empty ones", () => {
    const { vibes, feedCount } = parseVibes(
      {
        feedCount: 12,
        vibes: [
          { key: "cinema", people: [person("a")], locked: 5 },
          { key: "future-group", people: [person("b")], locked: 0 },
          { key: "food", people: [], locked: 2 },
          { key: "local", people: [person("c")], locked: 0 },
        ],
      },
      { interests: ["Movies"], city: "Delhi" },
    );
    expect(feedCount).toBe(12);
    expect(vibes.map((v) => [v.key, v.title, v.locked])).toEqual([
      ["cinema", "Cinephiles", 5],
      ["local", "They live in your city", 0],
    ]);
    expect(vibes[0].why).toBe("Because you like: Movies");
    expect(vibes[1].why).toBe("Because you live in Delhi");
    expect(vibeTotal(vibes[0])).toBe(6);
  });
});

// Regression (Round 5.3): Home / Discover is limited by the server too; the app shows what it gets and the count.
describe("Home / Discover feed", () => {
  it("keeps the server's people and locked count", () => {
    const r = parseFeed({ matches: [person("a"), person("b")], locked: 7, subscriber: false });
    expect(r.people.map((p) => p.id)).toEqual(["a", "b"]);
    expect(r.locked).toBe(7);
  });

  it("an older server without a locked count, or a bad value, means nothing locked", () => {
    expect(parseFeed({ matches: [person("a")] }).locked).toBe(0);
    expect(parseFeed({ matches: [], locked: -2 }).locked).toBe(0);
    expect(parseFeed({ matches: "x", locked: "5" })).toEqual({ people: [], locked: 0 });
    expect(parseFeed(null)).toEqual({ people: [], locked: 0 });
  });
});
