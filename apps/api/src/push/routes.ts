import express, { type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import type { PushDeviceInput, PushDeviceStore } from "./store.js";

const AndroidInput = z.object({
  platform: z.literal("android"),
  token: z
    .string()
    .min(20)
    .max(512)
    .regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9+/_=-]+\]$/),
});
const WebInput = z.object({
  platform: z.literal("web"),
  subscription: z
    .object({
      endpoint: z
        .string()
        .url()
        .max(2048)
        .refine((v) => v.startsWith("https://"), "HTTPS endpoint required"),
      expirationTime: z.number().nullable().optional(),
      keys: z
        .object({
          p256dh: z.string().min(20).max(256),
          auth: z.string().min(10).max(128),
        })
        .strict(),
    })
    .strict(),
});
const DeviceInput = z.discriminatedUnion("platform", [AndroidInput, WebInput]);

/** Authenticated, owner-scoped registration only. Delivery is deliberately a separate server capability. */
export function pushDevicesRouter(storeFor: (req: Request) => PushDeviceStore | null) {
  const router = express.Router();
  router.use(rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false }));
  router.post("/devices", async (req: Request, res: Response) => {
    const store = storeFor(req);
    if (!store) return res.status(503).json({ error: "Push registration is not configured." });
    const parsed = DeviceInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid push device." });
    try {
      await store.register(req.user!.id, parsed.data as PushDeviceInput);
      return res.status(204).end();
    } catch {
      return res.status(503).json({ error: "Could not register push notifications. Please try again." });
    }
  });
  router.delete("/devices", async (req: Request, res: Response) => {
    const store = storeFor(req);
    if (!store) return res.status(503).json({ error: "Push registration is not configured." });
    const parsed = DeviceInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid push device." });
    try {
      await store.remove(req.user!.id, parsed.data as PushDeviceInput);
      return res.status(204).end();
    } catch {
      return res.status(503).json({ error: "Could not remove push notifications. Please try again." });
    }
  });
  return router;
}
