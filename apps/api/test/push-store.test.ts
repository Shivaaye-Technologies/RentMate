import { describe, expect, it, vi } from "vitest";
import { registerPushDevice, PushDeviceStoreError } from "../src/push/store.js";

describe("registerPushDevice", () => {
  it("uses the authenticated database RPC for Android endpoints without sending a user id", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    await registerPushDevice({ rpc } as never, {
      platform: "android",
      token: "ExponentPushToken[abcdefghijklmnopqrstuv]",
    });
    expect(rpc).toHaveBeenCalledWith("register_push_device", {
      p_platform: "android",
      p_token: "ExponentPushToken[abcdefghijklmnopqrstuv]",
      p_subscription: null,
    });
  });

  it("uses the same atomic RPC for browser endpoints", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    const subscription = {
      endpoint: "https://push.example.test/send/abcdefghijklmnopqrst",
      keys: { p256dh: "abcdefghijklmnopqrstuvwx", auth: "abcdefghijklmnop" },
    };
    await registerPushDevice({ rpc } as never, { platform: "web", subscription });
    expect(rpc).toHaveBeenCalledWith("register_push_device", {
      p_platform: "web",
      p_token: null,
      p_subscription: subscription,
    });
  });

  it("fails closed when the ownership RPC rejects registration", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: new Error("unique violation") });
    await expect(
      registerPushDevice({ rpc } as never, {
        platform: "android",
        token: "ExponentPushToken[abcdefghijklmnopqrstuv]",
      }),
    ).rejects.toBeInstanceOf(PushDeviceStoreError);
  });
});
