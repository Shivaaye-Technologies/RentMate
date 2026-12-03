import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { classifyAuthError, requireAuth, type TokenVerifier } from "../src/auth.js";

function app(verify: TokenVerifier) {
  const a = express();
  a.get("/x", requireAuth(verify), (_req, res) => res.json({ ok: true }));
  return a;
}

describe("sign-in check failures are not reported as invalid tokens", () => {
  it("classifies Supabase errors", () => {
    expect(classifyAuthError({ status: 401 })).toBe("invalid");
    expect(classifyAuthError({ status: 403 })).toBe("invalid");
    expect(classifyAuthError({ status: 500 })).toBe("unavailable");
    expect(classifyAuthError({})).toBe("unavailable");
    expect(classifyAuthError(null)).toBe("unavailable");
  });
  it("answers 401 for a rejected token and 503 when the check itself failed", async () => {
    expect(
      (
        await request(app(async () => null))
          .get("/x")
          .set("Authorization", "Bearer t")
      ).status,
    ).toBe(401);
    const down = app(async () => {
      throw new Error("fetch failed");
    });
    const res = await request(down).get("/x").set("Authorization", "Bearer t");
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/temporarily unavailable/);
  });
});
