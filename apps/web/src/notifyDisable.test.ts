// disableWebPush runs before sign-out, so it must never wait on the network for longer than its timeout.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("./supabase", () => ({ supabase: { auth: { getSession: spies.getSession } } }));
vi.mock("./api", () => ({ apiBaseUrl: () => "https://api.example.test" }));

import { DEVICE_REVOKE_TIMEOUT_MS, disableWebPush } from "./notify";

function stubBrowser(unsubscribe: () => Promise<boolean>) {
  const subscription = { toJSON: () => ({ endpoint: "https://push.example.test/e1" }), unsubscribe };
  vi.stubGlobal("navigator", {
    serviceWorker: {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }),
    },
  });
}

describe("disableWebPush", () => {
  beforeEach(() => {
    spies.getSession.mockResolvedValue({ data: { session: { access_token: "jwt-1" } } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("bounds the device-removal request with a timeout signal", async () => {
    stubBrowser(async () => true);
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const timeout = vi.spyOn(AbortSignal, "timeout");

    await disableWebPush();

    expect(timeout).toHaveBeenCalledWith(DEVICE_REVOKE_TIMEOUT_MS);
    const init = fetchMock.mock.calls[0][1];
    expect(init?.method).toBe("DELETE");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(DEVICE_REVOKE_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  it("rejects (so sign-out still proceeds via its finally) when the request is aborted", async () => {
    stubBrowser(async () => true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      }),
    );
    await expect(disableWebPush()).rejects.toThrow(/timed out/);
  });

  it("revokes the local subscription before any network call and skips the API without a session", async () => {
    const order: string[] = [];
    stubBrowser(async () => {
      order.push("unsubscribe");
      return true;
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    spies.getSession.mockResolvedValue({ data: { session: null } });

    await disableWebPush();

    expect(order).toEqual(["unsubscribe"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
