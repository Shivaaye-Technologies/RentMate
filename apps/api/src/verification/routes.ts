import express, { type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { SIGNATURE_HEADER, verifySignature } from "../signedWebhook.js";
import { VerificationStoreError, type VerificationStore } from "./store.js";

export interface VerificationDeps {
  /** Shared with the vendor adapter (VERIFICATION_WEBHOOK_SECRET). */
  webhookSecret: string;
  store: VerificationStore;
  /** Seconds since the epoch; injectable for tests. */
  now?: () => number;
}

const uuid = z.string().uuid();
/** The adapter's normalised event. Unknown fields are refused so nothing unexpected (images, ID numbers) slips in. */
export const VerificationEvent = z
  .object({
    event_id: z.string().regex(/^[A-Za-z0-9:._-]{8,200}$/),
    user_id: uuid,
    kind: z.enum(["selfie", "government_id"]),
    status: z.enum(["pending", "verified", "failed", "expired", "revoked"]),
    provider: z.string().regex(/^[a-z0-9_]{2,40}$/),
    reference: z.string().min(1).max(200),
    adult: z.boolean().nullable().optional(),
    gender: z.enum(["female", "male", "other"]).nullable().optional(),
    id_last4: z
      .string()
      .regex(/^[0-9A-Za-z]{4}$/)
      .nullable()
      .optional(),
    expires_at: z.string().datetime({ offset: true }).nullable().optional(),
    /** The vendor's decision time. Required: results apply only in decision order. */
    decided_at: z.string().datetime({ offset: true }),
  })
  .strict()
  .refine((e) => e.kind === "government_id" || (e.adult == null && e.gender == null && e.id_last4 == null), {
    message: "Selfie results carry no identity details",
  });

/**
 * POST /api/v1/verification/webhook: identity-verification results from the vendor adapter. Mounted before the JSON
 * parser (the signature covers the raw bytes) and outside requireAuth (the adapter signs it). Unsigned, stale or
 * tampered requests get 401 and nothing is stored; a 500 lets the adapter retry, and the event id makes that safe.
 */
export function verificationWebhookRouter(deps: VerificationDeps | null) {
  const r = express.Router();
  r.post(
    "/",
    rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false }),
    express.raw({ type: () => true, limit: "16kb" }),
    (req: Request, res: Response) => {
      void (async () => {
        if (!deps) {
          res.status(503).json({ error: "Verification is not set up on this server." });
          return;
        }
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const sig = verifySignature(deps.webhookSecret, body, req.header(SIGNATURE_HEADER), deps.now?.());
        if (!sig.ok) {
          res.status(401).json({ error: "Invalid webhook signature" });
          return;
        }
        let json: unknown;
        try {
          json = JSON.parse(body.toString("utf8"));
        } catch {
          res.status(400).json({ error: "Body must be JSON" });
          return;
        }
        const parsed = VerificationEvent.safeParse(json);
        if (!parsed.success) {
          res.status(400).json({ error: "Invalid verification event" });
          return;
        }
        const e = parsed.data;
        try {
          const status = await deps.store.record({
            eventId: e.event_id,
            userId: e.user_id,
            kind: e.kind,
            status: e.status,
            provider: e.provider,
            reference: e.reference,
            adult: e.adult ?? null,
            gender: e.gender ?? null,
            idLast4: e.id_last4 ?? null,
            expiresAt: e.expires_at ?? null,
            decidedAt: e.decided_at,
          });
          // "stale" and "contradictory" are answered 200 so the adapter stops retrying; nothing changed.
          res.json({
            ok: true,
            duplicate: status === "duplicate",
            applied: !["duplicate", "stale", "contradictory"].includes(status),
            status,
          });
        } catch (err) {
          if (err instanceof VerificationStoreError && err.code === "22023") {
            res.status(400).json({ error: "Invalid verification event" });
            return;
          }
          console.error("[api] verification record failed:", err instanceof Error ? err.message : err);
          res.status(500).json({ error: "Could not record the result" });
        }
      })();
    },
  );
  return r;
}
