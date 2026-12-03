import express, { type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { verifyBodyHmac } from "../signedWebhook.js";
import type { RazorpayApi } from "./razorpay.js";
import { PaymentStoreError, type MemberPaymentStore, type SystemPaymentStore } from "./store.js";

export interface PaymentDeps {
  razorpay: RazorpayApi;
  /** Public test key id for the browser checkout (never the secret). */
  keyId: string;
  webhookSecret: string;
  system: SystemPaymentStore;
  memberStoreFor: (req: Request) => MemberPaymentStore | null;
}

export const OrderInput = z
  .object({
    package: z.string().regex(/^[A-Za-z0-9_-]{2,40}$/),
    request_key: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  })
  .strict();

/**
 * POST /api/v1/payments/orders (signed in): the database prices the package and records the order; the API creates
 * the Razorpay test order for exactly that amount. The browser sends only a package code and a request key; it never
 * sends an amount. A retried request returns the same order.
 */
export function paymentsRouter(deps: PaymentDeps | null) {
  const r = express.Router();
  r.post(
    "/orders",
    rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false }),
    (req: Request, res: Response) => {
      void (async () => {
        const member = deps?.memberStoreFor(req) ?? null;
        if (!deps || !member) {
          res.status(503).json({ error: "Token purchases are not set up on this server." });
          return;
        }
        const parsed = OrderInput.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: "Choose a package." });
          return;
        }
        try {
          const order = await member.createOrder(parsed.data.package, parsed.data.request_key);
          const view = await deps.system.orderForProvider(order.orderId, req.user!.id);
          if (!view) {
            res.status(404).json({ error: "Order not found." });
            return;
          }
          let providerOrderId = view.providerOrderId;
          if (!providerOrderId) {
            providerOrderId = (
              await deps.razorpay.createOrder({
                amountPaise: view.totalPaise,
                currency: view.currency,
                receipt: order.orderId,
              })
            ).id;
            await deps.system.attachProviderOrder(order.orderId, providerOrderId);
          }
          res.json({
            order_id: order.orderId,
            razorpay_order_id: providerOrderId,
            amount_paise: view.totalPaise,
            currency: view.currency,
            tokens: order.tokens,
            key_id: deps.keyId,
          });
        } catch (err) {
          if (err instanceof PaymentStoreError && err.code === "P0001") {
            res.status(409).json({ error: err.message });
            return;
          }
          console.error("[api] payment order failed:", err instanceof Error ? err.message : err);
          res.status(502).json({ error: "Could not start the payment. Try again." });
        }
      })();
    },
  );
  return r;
}

/** The fields RentMate reads from a Razorpay event; everything else is ignored. */
const RazorpayEvent = z.object({
  event: z.string().max(60),
  payload: z
    .object({
      payment: z
        .object({
          entity: z.object({
            id: z.string().regex(/^pay_[A-Za-z0-9]+$/),
            order_id: z
              .string()
              .regex(/^order_[A-Za-z0-9]+$/)
              .nullable()
              .optional(),
            amount: z.number().int().nonnegative(),
            currency: z.string().regex(/^[A-Z]{3}$/),
          }),
        })
        .optional(),
      refund: z
        .object({
          entity: z.object({
            id: z
              .string()
              .regex(/^rfnd_[A-Za-z0-9]+$/)
              .optional(),
            payment_id: z.string().regex(/^pay_[A-Za-z0-9]+$/),
            amount: z.number().int().nonnegative(),
            currency: z.string().regex(/^[A-Z]{3}$/),
          }),
        })
        .optional(),
    })
    .passthrough(),
});

/**
 * POST /api/v1/payments/razorpay/webhook: Razorpay's events. Mounted before the JSON parser (the signature covers the
 * raw body) and outside requireAuth. X-Razorpay-Signature must be the HMAC-SHA256 of the raw body with the webhook
 * secret (constant-time check). Only signed events credit tokens; the database keeps each event once.
 */
export function razorpayWebhookRouter(deps: Pick<PaymentDeps, "webhookSecret" | "system"> | null) {
  const r = express.Router();
  r.post(
    "/",
    rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: "draft-7", legacyHeaders: false }),
    express.raw({ type: () => true, limit: "64kb" }),
    (req: Request, res: Response) => {
      void (async () => {
        if (!deps) {
          res.status(503).json({ error: "Payments are not set up on this server." });
          return;
        }
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (!verifyBodyHmac(deps.webhookSecret, body, req.header("x-razorpay-signature"))) {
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
        const parsed = RazorpayEvent.safeParse(json);
        if (!parsed.success) {
          res.status(400).json({ error: "Invalid Razorpay event" });
          return;
        }
        const e = parsed.data;
        const payment = e.payload.payment?.entity;
        const refund = e.payload.refund?.entity;
        const paymentId = refund?.payment_id ?? payment?.id ?? null;
        // Razorpay sends a unique x-razorpay-event-id. Without it, a refund is identified by its own refund id (two
        // partial refunds of one payment are different events) and anything else by the event type and payment.
        const header = req.header("x-razorpay-event-id");
        const eventId =
          header && /^[A-Za-z0-9_.:-]{8,200}$/.test(header)
            ? header
            : `${e.event}:${refund?.id ?? paymentId ?? "none"}`;
        try {
          const outcome = await deps.system.recordEvent({
            eventId,
            type: e.event,
            paymentId,
            providerOrderId: payment?.order_id ?? null,
            amountPaise: refund?.amount ?? payment?.amount ?? null,
            currency: refund?.currency ?? payment?.currency ?? null,
          });
          res.json({ ok: true, outcome });
        } catch (err) {
          console.error("[api] payment event failed:", err instanceof Error ? err.message : err);
          res.status(500).json({ error: "Could not record the event" });
        }
      })();
    },
  );
  return r;
}
