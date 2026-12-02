import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { normalizePerson, type Person } from "./api";
import { DiscoverHub } from "./components/DiscoverHub";

const person = (id: string, displayName: string, verified: boolean): Person =>
  normalizePerson({
    id,
    score: 1,
    sharedInterests: [],
    displayName,
    age: 27,
    bio: "",
    interests: [],
    lookingFor: "friendship",
    photoPath: null,
    verified,
    online: false,
    distanceKm: null,
    joinedAt: null,
  });

/** The markup of each Discover tile's name line, keyed by the name shown. */
function tileNames(people: Person[]): Map<string, string> {
  const html = renderToStaticMarkup(
    createElement(DiscoverHub, {
      people,
      summary: null,
      onEditProfile: () => {},
      likesCount: 0,
      onOpenLikes: () => {},
      onOpen: () => {},
    }),
  );
  const names = new Map<string, string>();
  for (const m of html.matchAll(/<span class="tile-name">(.*?)<\/span>/g)) {
    const name = /^([^,<]+),/.exec(m[1])?.[1];
    if (name) names.set(name, m[1]);
  }
  return names;
}

// Regression (PR #21): removing the demo badge also removed the verified badge from Discover tiles.
describe("Discover tiles", () => {
  it("show the verified badge for verified members only", () => {
    const names = tileNames([person("a", "Asha", true), person("b", "Ravi", false)]);
    expect(names.get("Asha")).toContain('aria-label="Verified"');
    expect(names.get("Ravi")).toBeDefined();
    expect(names.get("Ravi")).not.toContain('aria-label="Verified"');
  });
});
