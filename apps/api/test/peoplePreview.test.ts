// Regression (Round 5.1): Nearby and Vibes limits are enforced by the server. Free members get at most 6 people per
// ring or Vibe, subscribers get everyone, the entitlement comes from the store (the database), never the request,
// and people beyond the limit are never sent.
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, type ProfileStore } from "../src/app.js";
import type { TokenVerifier } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import type { MatchProfile } from "../src/matching.js";
import { capFor, FREE_PREVIEW_LIMIT, nearbyFor, vibesFor } from "../src/preview.js";
import { SupabaseProfileStore, toMatchProfile } from "../src/supabaseStore.js";

const verifier: TokenVerifier = async (token) =>
  token === "free"
    ? { id: "free-member" }
    : token === "paid"
      ? { id: "paid-member" }
      : token === "tester"
        ? { id: "tester-member" }
        : null;

const me = (id: string): MatchProfile => ({
  id,
  age: 30,
  interests: ["Movies"],
  lookingFor: "friendship",
  ageMin: 18,
  ageMax: 60,
  city: "Delhi",
  // Only the database sets this (get_my_profile); members cannot change it.
  ...(id === "tester-member" ? { tester: true } : {}),
});

/** Ten people within 2 km, all into movies and living in Delhi; two more with hidden distance. */
const candidates: MatchProfile[] = [
  ...Array.from({ length: 10 }, (_, i) => ({
    id: `near-${i}`,
    displayName: `Near ${i}`,
    age: 25 + i,
    interests: ["Movies"],
    lookingFor: "friendship" as const,
    ageMin: 18,
    ageMax: 60,
    distanceKm: 1 + i / 10,
    online: false,
    details: { city: "Delhi" },
  })),
  ...["hidden-a", "hidden-b"].map((id) => ({
    id,
    age: 30,
    interests: ["Cooking"],
    lookingFor: "friendship" as const,
    ageMin: 18,
    ageMax: 60,
    distanceKm: null,
    online: false,
    details: {},
  })),
];

function appWith(subscribers: string[], opts: { noEntitlement?: boolean; failEntitlement?: boolean } = {}) {
  const store: ProfileStore = {
    upsertProfile: async () => undefined,
    getProfile: async (id) => me(id),
    listCandidates: async () => candidates,
    ...(opts.noEntitlement
      ? {}
      : {
          isSubscriber: async (id: string) => {
            if (opts.failEntitlement) throw new Error("Loading subscription failed: timeout");
            return subscribers.includes(id);
          },
        }),
  };
  return createApp({ config: loadConfig({}), verifyToken: verifier, storeFor: () => store });
}

afterEach(() => vi.unstubAllGlobals());

describe("server-side Nearby and Vibes limits", () => {
  it("a free member gets 6 people in a ring and a count of the rest, never the hidden ones", async () => {
    const res = await request(appWith(["paid-member"]))
      .get("/api/v1/people/nearby?ring=2")
      .set("Authorization", "Bearer free");
    expect(res.status).toBe(200);
    expect(res.body.subscriber).toBe(false);
    expect(res.body.people).toHaveLength(FREE_PREVIEW_LIMIT);
    expect(res.body.locked).toBe(4);
    expect(res.body.people.map((p: { id: string }) => p.id)).toEqual([
      "near-0",
      "near-1",
      "near-2",
      "near-3",
      "near-4",
      "near-5",
    ]);
    const body = JSON.stringify(res.body);
    for (const id of ["near-6", "near-7", "near-8", "near-9", "Near 9"]) expect(body).not.toContain(id);
    expect(res.body.withDistance).toBe(10);
    expect(res.body.feedCount).toBe(12);
  });

  it("a subscriber gets everyone in the ring", async () => {
    const res = await request(appWith(["paid-member"]))
      .get("/api/v1/people/nearby?ring=all")
      .set("Authorization", "Bearer paid");
    expect(res.status).toBe(200);
    expect(res.body.subscriber).toBe(true);
    expect(res.body.people).toHaveLength(12);
    expect(res.body.locked).toBe(0);
  });

  it("ignores any subscription claim in the request", async () => {
    const res = await request(appWith([]))
      .get("/api/v1/people/nearby?ring=all&subscriber=true&is_subscriber=1")
      .set("Authorization", "Bearer free")
      .set("X-Subscriber", "true");
    expect(res.body.subscriber).toBe(false);
    expect(res.body.people).toHaveLength(6);
    expect(res.body.locked).toBe(6);
  });

  it("treats a store without an entitlement check as free, and an entitlement error as a failure", async () => {
    const free = await request(appWith(["paid-member"], { noEntitlement: true }))
      .get("/api/v1/people/nearby?ring=all")
      .set("Authorization", "Bearer paid");
    expect(free.body.subscriber).toBe(false);
    expect(free.body.people).toHaveLength(6);
    const failed = await request(appWith(["paid-member"], { failEntitlement: true }))
      .get("/api/v1/people/nearby?ring=all")
      .set("Authorization", "Bearer paid");
    expect(failed.status).toBe(500);
    expect(failed.body.people).toBeUndefined();
  });

  it("caps every Vibe for free members and not for subscribers", async () => {
    const free = await request(appWith([])).get("/api/v1/people/vibes").set("Authorization", "Bearer free");
    expect(free.status).toBe(200);
    expect(free.body.feedCount).toBe(12);
    const keys = free.body.vibes.map((v: { key: string }) => v.key);
    expect(keys).toEqual(["local", "nearby", "cinema", "food"]);
    for (const v of free.body.vibes) expect(v.people.length).toBeLessThanOrEqual(6);
    expect(free.body.vibes.find((v: { key: string }) => v.key === "cinema").locked).toBe(4);
    expect(JSON.stringify(free.body)).not.toContain("near-9");

    const paid = await request(appWith(["paid-member"]))
      .get("/api/v1/people/vibes")
      .set("Authorization", "Bearer paid");
    expect(paid.body.vibes.find((v: { key: string }) => v.key === "cinema").people).toHaveLength(10);
    expect(paid.body.vibes.every((v: { locked: number }) => v.locked === 0)).toBe(true);
  });

  it("needs sign-in and a valid ring", async () => {
    expect((await request(appWith([])).get("/api/v1/people/nearby")).status).toBe(401);
    expect((await request(appWith([])).get("/api/v1/people/vibes")).status).toBe(401);
    const bad = await request(appWith([]))
      .get("/api/v1/people/nearby?ring=50")
      .set("Authorization", "Bearer free");
    expect(bad.status).toBe(400);
  });

  it("the Supabase store asks the database for the caller's entitlement", async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        seen.push(`${init?.method ?? "GET"} ${new URL(String(url)).pathname}`);
        return new Response(JSON.stringify([{ is_subscriber: true }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const store = new SupabaseProfileStore("https://db.example", "publishable", "member-jwt");
    expect(await store.isSubscriber()).toBe(true);
    expect(seen).toEqual(["POST /rest/v1/rpc/my_subscription_entitlement"]);
  });
});

// Regression (Round 5.3): Home / Discover (GET /api/v1/matches) sent every candidate to free members.
describe("Home / Discover limit", () => {
  it("GET / lists the people routes, so a deployed build can be checked from outside", async () => {
    const res = await request(appWith([])).get("/");
    const paths = res.body.routes.map((r: { method: string; path: string }) => `${r.method} ${r.path}`);
    expect(paths).toEqual(
      expect.arrayContaining([
        "GET /api/v1/people/nearby",
        "GET /api/v1/people/vibes",
        "DELETE /api/v1/account",
      ]),
    );
  });

  it("a free member gets 6 people per load and a count of the rest; the others are never sent", async () => {
    const res = await request(appWith(["paid-member"]))
      .get("/api/v1/matches")
      .set("Authorization", "Bearer free");
    expect(res.status).toBe(200);
    expect(res.body.subscriber).toBe(false);
    expect(res.body.matches).toHaveLength(FREE_PREVIEW_LIMIT);
    expect(res.body.locked).toBe(candidates.length - FREE_PREVIEW_LIMIT);
    const sent = new Set(res.body.matches.map((p: { id: string }) => p.id));
    const body = JSON.stringify(res.body);
    for (const c of candidates) if (!sent.has(c.id)) expect(body).not.toContain(c.id);
  });

  it("a subscriber gets everyone, and a subscription claim in the request is ignored", async () => {
    const paid = await request(appWith(["paid-member"]))
      .get("/api/v1/matches")
      .set("Authorization", "Bearer paid");
    expect(paid.body.subscriber).toBe(true);
    expect(paid.body.matches).toHaveLength(candidates.length);
    expect(paid.body.locked).toBe(0);
    const claim = await request(appWith([]))
      .get("/api/v1/matches?subscriber=true")
      .set("Authorization", "Bearer free")
      .set("X-Subscriber", "true");
    expect(claim.body.matches).toHaveLength(FREE_PREVIEW_LIMIT);
  });

  it("an entitlement failure is a failure, not a free or full list", async () => {
    const res = await request(appWith(["paid-member"], { failEntitlement: true }))
      .get("/api/v1/matches")
      .set("Authorization", "Bearer paid");
    expect(res.status).toBe(500);
    expect(res.body.matches).toBeUndefined();
  });
});

// Regression (Round 5.3): admin-assigned testers (demo QA) are not limited to the free preview.
describe("testers", () => {
  it("a tester gets everyone on Home / Discover with nothing locked, and is not reported as a subscriber", async () => {
    const res = await request(appWith([])).get("/api/v1/matches").set("Authorization", "Bearer tester");
    expect(res.status).toBe(200);
    expect(res.body.matches).toHaveLength(candidates.length);
    expect(res.body.locked).toBe(0);
    expect(res.body.subscriber).toBe(false);
  });

  it("a tester gets every ring and Vibe in full", async () => {
    const nearby = await request(appWith([]))
      .get("/api/v1/people/nearby?ring=all")
      .set("Authorization", "Bearer tester");
    expect(nearby.body.locked).toBe(0);
    expect(nearby.body.people).toHaveLength(candidates.length);
    const vibes = await request(appWith([]))
      .get("/api/v1/people/vibes")
      .set("Authorization", "Bearer tester");
    for (const v of vibes.body.vibes) expect(v.locked).toBe(0);
  });

  it("a free member is still limited, whatever the request claims", async () => {
    const res = await request(appWith([]))
      .get("/api/v1/matches?tester=true")
      .set("Authorization", "Bearer free")
      .set("X-Tester", "true");
    expect(res.body.matches).toHaveLength(FREE_PREVIEW_LIMIT);
  });

  it("only the database's is_tester flag makes a tester", () => {
    const row = {
      id: "u",
      display_name: "U",
      age: 30,
      bio: "",
      interests: [],
      looking_for: "friendship" as const,
      age_min: 18,
      age_max: 60,
    };
    expect(toMatchProfile({ ...row, is_tester: true }).tester).toBe(true);
    expect(toMatchProfile({ ...row, is_tester: false }).tester).toBeUndefined();
    expect(toMatchProfile(row).tester).toBeUndefined();
  });
});

// Regression (Round 5.3): blocking is enforced by the database's candidate list (private.people excludes blocks in
// both directions). The API must never add anyone who is not in that list, on any discovery route, for anyone.
describe("blocked people stay out of every discovery route", () => {
  const blockedId = "blocked-person";
  // The blocked person would otherwise be nearby and share every interest, so they would appear everywhere.
  const withBlocked: MatchProfile[] = [
    ...candidates,
    { ...candidates[0]!, id: blockedId, displayName: "Blocked", interests: ["Movies", "Cooking", "Music"] },
  ];
  const withoutBlocked = () => {
    const store: ProfileStore = {
      upsertProfile: async () => undefined,
      getProfile: async (id) => me(id),
      // What the database returns: everyone except the person in a block with the caller.
      listCandidates: async () => withBlocked.filter((c) => c.id !== blockedId),
      isSubscriber: async (id: string) => id === "paid-member",
    };
    return createApp({ config: loadConfig({}), verifyToken: verifier, storeFor: () => store });
  };
  for (const token of ["free", "paid", "tester"]) {
    it(`${token}: /matches, Nearby (every ring) and Vibes never contain the blocked person`, async () => {
      const app = withoutBlocked();
      const auth = { Authorization: `Bearer ${token}` };
      const bodies = [
        (await request(app).get("/api/v1/matches").set(auth)).body,
        ...(await Promise.all(
          ["2", "5", "10", "all"].map(
            async (ring) => (await request(app).get(`/api/v1/people/nearby?ring=${ring}`).set(auth)).body,
          ),
        )),
        (await request(app).get("/api/v1/people/vibes").set(auth)).body,
      ];
      for (const body of bodies) {
        expect(body.error).toBeUndefined();
        expect(JSON.stringify(body)).not.toContain(blockedId);
      }
    });
  }
});

describe("candidate source", () => {
  const stubRpc = (reply: (fn: string) => Response) => {
    const seen: { fn: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const fn = new URL(String(url)).pathname.replace("/rest/v1/rpc/", "");
        seen.push({ fn, body: JSON.parse(String(init?.body ?? "{}")) });
        return reply(fn);
      }),
    );
    return seen;
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("with the discovery secret the API asks for the full list, presenting the secret", async () => {
    const seen = stubRpc(() => json([]));
    const secret = "d".repeat(40);
    await new SupabaseProfileStore(
      "https://db.example",
      "publishable",
      "member-jwt",
      secret,
    ).listCandidates();
    expect(seen.map((s) => s.fn)).toEqual(["discover_candidates_for_api"]);
    expect(seen[0].body).toMatchObject({ p_secret: secret, p_limit: 500 });
  });

  it("without the secret it uses discover_profiles (which the database caps for free members)", async () => {
    const seen = stubRpc(() => json([]));
    await new SupabaseProfileStore("https://db.example", "publishable", "member-jwt").listCandidates();
    expect(seen.map((s) => s.fn)).toEqual(["discover_profiles"]);
  });

  it("falls back only when the database does not have the function yet", async () => {
    const seen = stubRpc((fn) =>
      fn === "discover_candidates_for_api"
        ? json({ code: "PGRST202", message: "Could not find the function" }, 404)
        : json([]),
    );
    await new SupabaseProfileStore("https://db.example", "p", "jwt", "s".repeat(40)).listCandidates();
    expect(seen.map((s) => s.fn)).toEqual(["discover_candidates_for_api", "discover_profiles"]);

    stubRpc(() => json({ code: "42501", message: "Not allowed." }, 403));
    await expect(
      new SupabaseProfileStore("https://db.example", "p", "jwt", "w".repeat(40)).listCandidates(),
    ).rejects.toThrow(/Loading candidates failed/);
  });
});

describe("preview helpers", () => {
  it("caps only free members", () => {
    expect(capFor([1, 2, 3, 4, 5, 6, 7], false)).toEqual({ visible: [1, 2, 3, 4, 5, 6], locked: 1 });
    expect(capFor([1, 2, 3, 4, 5, 6, 7], true)).toEqual({ visible: [1, 2, 3, 4, 5, 6, 7], locked: 0 });
    expect(capFor([1, 2], false)).toEqual({ visible: [1, 2], locked: 0 });
  });

  it("rings are nearest first and Everyone includes hidden distances", () => {
    const p = (id: string, d: number | null) => ({
      id,
      interests: [],
      distanceKm: d,
      joinedAt: null,
      city: null,
    });
    expect(nearbyFor([p("a", 7), p("b", 1), p("c", null)], "5").map((x) => x.id)).toEqual(["b"]);
    expect(nearbyFor([p("a", 7), p("b", 1), p("c", null)], "all").map((x) => x.id)).toEqual(["b", "a", "c"]);
  });

  it("new faces are people who joined in the last 7 days", () => {
    const now = Date.parse("2026-11-28T12:00:00Z");
    const v = vibesFor(
      [
        { id: "n", interests: [], distanceKm: null, joinedAt: "2026-11-25T00:00:00Z", city: null },
        { id: "o", interests: [], distanceKm: null, joinedAt: "2026-10-01T00:00:00Z", city: null },
      ],
      { city: null },
      now,
    );
    expect(v).toEqual([{ key: "new", people: [expect.objectContaining({ id: "n" })] }]);
  });
});
