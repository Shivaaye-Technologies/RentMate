// Regression (Round 5.1): PUT /api/v1/profile with a phone number, email or link in the name or bio. The database's
// contact guard refuses it (23514, detail "contact:<kind>"); the API must pass that member-facing message through as
// 422 contact_info instead of a generic 500.
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, type ProfileStore } from "../src/app.js";
import type { TokenVerifier } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { ContactInfoError, contactRefusalKind } from "../src/profileErrors.js";
import { SupabaseProfileStore } from "../src/supabaseStore.js";

const verifier: TokenVerifier = async (token) => (token === "token-a" ? { id: "member-a" } : null);
const profile = {
  displayName: "Nina",
  age: 30,
  bio: "ping me on 98765 43210",
  interests: ["books"],
  lookingFor: "friendship",
  ageMin: 21,
  ageMax: 40,
};
const PHONE =
  "Phone numbers can't be shared on RentMate. Keep talking here: in-app calls keep your number private.";

afterEach(() => vi.unstubAllGlobals());

describe("contact-detail refusals through the API", () => {
  it("recognises only the contact guard's refusal", () => {
    expect(contactRefusalKind({ code: "23514", details: "contact:phone" })).toBe("phone");
    expect(contactRefusalKind({ code: "23514", details: "Failing row contains (...)" })).toBeNull();
    expect(contactRefusalKind({ code: "P0001", details: "contact:phone" })).toBeNull();
    expect(contactRefusalKind(null)).toBeNull();
  });

  it("returns 422 contact_info with the guard's message", async () => {
    const store: ProfileStore = {
      upsertProfile: async () => {
        throw new ContactInfoError(PHONE, "phone");
      },
      getProfile: async () => null,
      listCandidates: async () => [],
    };
    const app = createApp({ config: loadConfig({}), verifyToken: verifier, storeFor: () => store });
    const res = await request(app)
      .put("/api/v1/profile")
      .set("Authorization", "Bearer token-a")
      .send(profile);
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: PHONE, code: "contact_info", kind: "phone" });
  });

  it("the Supabase store turns the PostgREST refusal into ContactInfoError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ code: "23514", message: PHONE, details: "contact:phone", hint: null }),
            {
              status: 400,
              headers: { "content-type": "application/json" },
            },
          ),
      ),
    );
    const store = new SupabaseProfileStore("https://db.example", "publishable", "member-jwt");
    const err = await store.upsertProfile("member-a", profile as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContactInfoError);
    expect((err as ContactInfoError).kind).toBe("phone");
    expect((err as Error).message).toBe(PHONE);
  });

  it("other check violations stay ordinary failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ code: "23514", message: "violates check", details: null, hint: null }),
            {
              status: 400,
              headers: { "content-type": "application/json" },
            },
          ),
      ),
    );
    const store = new SupabaseProfileStore("https://db.example", "publishable", "member-jwt");
    const err = await store.upsertProfile("member-a", profile as never).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(ContactInfoError);
  });
});
