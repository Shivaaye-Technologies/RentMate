import express, { type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { SIGNATURE_HEADER, verifySignature } from "../signedWebhook.js";
import type { PayoutStore } from "./store.js";

export interface PayoutWebhookDeps {
  /** Shared with the payout provider adapter (PAYOUT_WEBHOOK_SECRET). */
  webhookSecret: string;
  store: PayoutStore;
  now?: () => number;
}

/** The adapter's normalised event: a payout result, or a verified beneficiary (PAN and bank checked by the provider). */
export const PayoutWebhookEvent = z.discriminatedUnion("kind", [
  z
    .object({
      event_id: z.string().regex(/^[A-Za-z0-9:._-]{8,200}$/),
      kind: z.literal("payout"),
      reference: z.string().regex(/^[A-Za-z0-9_.:-]{3,120}$/),
      status: z.enum(["paid", "failed", "reversed"]),
      reason: z.string().max(300).nullable().optional(),
      /** Our payout key, echoed by the provider: lets a delayed result settle a payout whose submission timed out. */
      payout_key: z
        .string()
        .regex(/^payout:[0-9a-f-]{36}$/)
        .nullable()
        .optional(),
    })
    .strict(),
  z
    .object({
      event_id: z.string().regex(/^[A-Za-z0-9:._-]{8,200}$/),
      kind: z.literal("beneficiary"),
      reference: z.string().regex(/^[A-Za-z0-9_.:-]{3,120}$/),
      status: z.enum(["pending", "verified", "failed", "revoked"]),
      creator_id: z.string().uuid(),
      account_last4: z
        .string()
        .regex(/^[0-9]{4}$/)
        .nullable()
        .optional(),
    })
    .strict(),
]);

/**
 * POST /api/v1/payouts/webhook: payout and beneficiary results from the payout provider adapter. Raw body, signature
 * checked before anything else, outside requireAuth. Each event id is stored once by the database; a 500 makes the
 * adapter retry safely.
 */
export function payoutWebhookRouter(deps: PayoutWebhookDeps | null) {
  const r = express.Router();
  r.post(
    "/",
    rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false }),
    express.raw({ type: () => true, limit: "16kb" }),
    (req: Request, res: Response) => {
      void (async () => {
        if (!deps) {
          res.status(503).json({ error: "Payouts are not set up on this server." });
          return;
        }
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (!verifySignature(deps.webhookSecret, body, req.header(SIGNATURE_HEADER), deps.now?.()).ok) {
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
        const parsed = PayoutWebhookEvent.safeParse(json);
        if (!parsed.success) {
          res.status(400).json({ error: "Invalid payout event" });
          return;
        }
        const e = parsed.data;
        try {
          const outcome = await deps.store.recordEvent({
            eventId: e.event_id,
            kind: e.kind,
            reference: e.reference,
            status: e.status,
            reason: e.kind === "payout" ? (e.reason ?? null) : null,
            creatorId: e.kind === "beneficiary" ? e.creator_id : null,
            accountLast4: e.kind === "beneficiary" ? (e.account_last4 ?? null) : null,
            payoutKey: e.kind === "payout" ? (e.payout_key ?? null) : null,
          });
          res.json({ ok: true, outcome });
        } catch (err) {
          console.error("[api] payout event failed:", err instanceof Error ? err.message : err);
          res.status(500).json({ error: "Could not record the event" });
        }
      })();
    },
  );
  return r;
}
