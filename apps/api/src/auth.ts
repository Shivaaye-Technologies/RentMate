import type { NextFunction, Request, Response } from "express";
import { createClient } from "@supabase/supabase-js";

export interface AuthUser {
  id: string;
}

/** Resolves a bearer token to a user, or null if the token is invalid. */
export type TokenVerifier = (token: string) => Promise<AuthUser | null>;

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
    /** The caller's JWT, used to query Supabase under their own RLS permissions. */
    accessToken?: string;
  }
}

/** Thrown when Supabase Auth could not be asked (network, timeout, 5xx). Not the member's fault: answer 503. */
export class AuthUnavailableError extends Error {}

/** Supabase's answer to getUser: 4xx means the token is bad; no status or 5xx means Auth could not be reached. */
export function classifyAuthError(error: { status?: number } | null | undefined): "invalid" | "unavailable" {
  const status = error?.status;
  return typeof status === "number" && status >= 400 && status < 500 ? "invalid" : "unavailable";
}

/** Verifies tokens against Supabase Auth. */
export function supabaseVerifier(url: string, anonKey: string): TokenVerifier {
  const client = createClient(url, anonKey, { auth: { persistSession: false } });
  return async (token) => {
    const { data, error } = await client.auth.getUser(token);
    if (error) {
      if (classifyAuthError(error) === "unavailable") throw new AuthUnavailableError(error.message);
      return null;
    }
    if (!data.user) return null;
    return { id: data.user.id };
  };
}

/** Fails closed: when no verifier is configured, every protected route returns 503. */
export function requireAuth(verify: TokenVerifier | null) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!verify) {
      res.status(503).json({ error: "Authentication is not configured" });
      return;
    }
    const header = req.header("authorization") ?? "";
    const match = /^Bearer (.+)$/.exec(header);
    if (!match) {
      res.status(401).json({ error: "Missing bearer token" });
      return;
    }
    try {
      const user = await verify(match[1]);
      if (!user) {
        res.status(401).json({ error: "Invalid or expired token" });
        return;
      }
      req.user = user;
      req.accessToken = match[1];
      next();
    } catch {
      // A sign-in check that could not run is not an invalid token: answering 401 here made the apps refresh their
      // session in a loop whenever Supabase Auth was slow or unreachable.
      res.status(503).json({ error: "Sign-in check is temporarily unavailable" });
    }
  };
}
