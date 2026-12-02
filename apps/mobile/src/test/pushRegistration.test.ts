import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
  setNotificationChannelAsync: vi.fn(),
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  getExpoPushTokenAsync: vi.fn(),
  addPushTokenListener: vi.fn(),
  removeListener: vi.fn(),
  apiRequest: vi.fn(),
  record: vi.fn(),
  secureGetItemAsync: vi.fn(),
  secureSetItemAsync: vi.fn(),
  secureDeleteItemAsync: vi.fn(),
  secureData: new Map<string, string>(),
}));

vi.mock("expo-constants", () => ({
  default: {
    easConfig: { projectId: "rentmate-test-project" },
    expoConfig: { extra: { eas: { projectId: "rentmate-test-project" } } },
  },
}));

vi.mock("expo-notifications", () => ({
  AndroidImportance: { MAX: 5 },
  setNotificationChannelAsync: mocks.setNotificationChannelAsync,
  getPermissionsAsync: mocks.getPermissionsAsync,
  requestPermissionsAsync: mocks.requestPermissionsAsync,
  getExpoPushTokenAsync: mocks.getExpoPushTokenAsync,
  addPushTokenListener: mocks.addPushTokenListener,
}));

vi.mock("expo-secure-store", () => ({
  getItemAsync: mocks.secureGetItemAsync,
  setItemAsync: mocks.secureSetItemAsync,
  deleteItemAsync: mocks.secureDeleteItemAsync,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
}));

vi.mock("../lib/api", () => ({
  apiRequest: mocks.apiRequest,
}));

vi.mock("../lib/supabase", () => ({
  apiBaseUrl: "https://api.example.test",
}));

vi.mock("../lib/diagnostics", () => ({
  record: mocks.record,
}));

function makeSession(userId: string): Session {
  return {
    access_token: `access-${userId}`,
    user: { id: userId },
  } as Session;
}

async function loadModule() {
  return import("../lib/pushRegistration");
}

function grantConsent(userId: string) {
  mocks.secureData.set(`rentmate.push.android.consent.${userId}`, "enabled");
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.secureData.clear();

  mocks.setNotificationChannelAsync.mockResolvedValue(undefined);
  mocks.getPermissionsAsync.mockResolvedValue({ granted: true });
  mocks.requestPermissionsAsync.mockResolvedValue({ granted: true });
  mocks.getExpoPushTokenAsync.mockResolvedValue({
    data: "ExponentPushToken[test-device]",
  });
  mocks.apiRequest.mockResolvedValue({ ok: true });

  mocks.secureGetItemAsync.mockImplementation(async (key: string) => mocks.secureData.get(key) ?? null);
  mocks.secureSetItemAsync.mockImplementation(async (key: string, value: string) => {
    mocks.secureData.set(key, value);
  });
  mocks.secureDeleteItemAsync.mockImplementation(async (key: string) => {
    mocks.secureData.delete(key);
  });

  mocks.addPushTokenListener.mockReturnValue({
    remove: mocks.removeListener,
  });
});

describe("Android push registration", () => {
  it("creates the Android channel, registers with prior consent and caches its token", async () => {
    grantConsent("user-a");

    const { registerPushDevice } = await loadModule();
    await registerPushDevice(makeSession("user-a"));

    expect(mocks.setNotificationChannelAsync).toHaveBeenCalledWith(
      "default",
      expect.objectContaining({
        name: "RentMate notifications",
      }),
    );

    expect(mocks.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mocks.apiRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        base: "https://api.example.test",
        token: "access-user-a",
        method: "POST",
        path: "/api/v1/push/devices",
        body: {
          platform: "android",
          token: "ExponentPushToken[test-device]",
        },
      }),
    );

    expect(mocks.secureSetItemAsync).toHaveBeenCalledWith(
      "rentmate.push.android.expo-token.user-a",
      "ExponentPushToken[test-device]",
    );
    expect(mocks.addPushTokenListener).toHaveBeenCalledTimes(1);
  });

  it("does not prompt or register during session restoration without consent", async () => {
    const { registerPushDevice } = await loadModule();
    await registerPushDevice(makeSession("user-a"));

    expect(mocks.setNotificationChannelAsync).not.toHaveBeenCalled();
    expect(mocks.getPermissionsAsync).not.toHaveBeenCalled();
    expect(mocks.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
    expect(mocks.addPushTokenListener).not.toHaveBeenCalled();
  });

  it("does not register a device when permission is denied", async () => {
    grantConsent("user-a");
    mocks.getPermissionsAsync.mockResolvedValue({ granted: false });
    mocks.requestPermissionsAsync.mockResolvedValue({ granted: false });

    const { registerPushDevice } = await loadModule();
    await registerPushDevice(makeSession("user-a"));

    expect(mocks.apiRequest).not.toHaveBeenCalled();
    expect(mocks.secureSetItemAsync).not.toHaveBeenCalled();
    expect(mocks.addPushTokenListener).not.toHaveBeenCalled();
  });

  it("registers after explicit opt-in while a no-consent restoration is in flight", async () => {
    let resolveInitialConsent!: (value: string | null) => void;

    mocks.secureGetItemAsync.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInitialConsent = resolve;
        }),
    );

    const { registerPushDevice, enablePushNotifications } = await loadModule();
    const session = makeSession("user-a");

    // Session restoration begins before the user has opted in.
    const restoration = registerPushDevice(session);

    await vi.waitFor(() => {
      expect(mocks.secureGetItemAsync).toHaveBeenCalledTimes(1);
    });

    // The user explicitly enables notifications while restoration is pending.
    const enabling = enablePushNotifications(session);

    await vi.waitFor(() => {
      expect(mocks.secureSetItemAsync).toHaveBeenCalledWith(
        "rentmate.push.android.consent.user-a",
        "enabled",
      );
    });

    // The original restoration read completes with no prior consent.
    resolveInitialConsent(null);

    const [enabled] = await Promise.all([enabling, restoration]);

    expect(enabled).toBe(true);
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.apiRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        token: "access-user-a",
        method: "POST",
        path: "/api/v1/push/devices",
      }),
    );
    expect(mocks.addPushTokenListener).toHaveBeenCalledTimes(1);
  });

  it("requests permission and registers only after explicit enable", async () => {
    mocks.getPermissionsAsync.mockResolvedValueOnce({ granted: false }).mockResolvedValue({ granted: true });

    const { enablePushNotifications } = await loadModule();
    const enabled = await enablePushNotifications(makeSession("user-a"));

    expect(enabled).toBe(true);
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mocks.secureData.get("rentmate.push.android.consent.user-a")).toBe("enabled");
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.apiRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        token: "access-user-a",
        method: "POST",
      }),
    );
  });

  it("does not save consent or register when explicit permission is denied", async () => {
    mocks.getPermissionsAsync.mockResolvedValue({ granted: false });
    mocks.requestPermissionsAsync.mockResolvedValue({ granted: false });

    const { enablePushNotifications } = await loadModule();
    const enabled = await enablePushNotifications(makeSession("user-a"));

    expect(enabled).toBe(false);
    expect(mocks.secureData.has("rentmate.push.android.consent.user-a")).toBe(false);
    expect(mocks.apiRequest).not.toHaveBeenCalled();
  });

  it("registers refreshed tokens for the active account and updates the cache", async () => {
    grantConsent("user-a");
    const { registerPushDevice } = await loadModule();
    await registerPushDevice(makeSession("user-a"));

    const listener = mocks.addPushTokenListener.mock.calls[0]?.[0] as
      ((token: { data: string }) => void) | undefined;

    expect(listener).toBeTypeOf("function");

    listener?.({ data: "ExponentPushToken[rotated-device]" });

    // Registration of the refreshed token, then removal of the old one (3 calls in total).
    await vi.waitFor(() => {
      expect(mocks.apiRequest).toHaveBeenCalledTimes(3);
    });

    await vi.waitFor(() => {
      expect(mocks.secureData.get("rentmate.push.android.expo-token.user-a")).toBe(
        "ExponentPushToken[rotated-device]",
      );
    });

    expect(mocks.apiRequest).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        token: "access-user-a",
        method: "POST",
        body: {
          platform: "android",
          token: "ExponentPushToken[rotated-device]",
        },
      }),
    );
    expect(mocks.apiRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        token: "access-user-a",
        method: "DELETE",
        body: {
          platform: "android",
          token: "ExponentPushToken[test-device]",
        },
      }),
    );
  });

  it("does not replace the cached token when a refreshed-token POST fails", async () => {
    grantConsent("user-a");
    mocks.apiRequest
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error("network unavailable"));

    const { registerPushDevice } = await loadModule();
    await registerPushDevice(makeSession("user-a"));

    const listener = mocks.addPushTokenListener.mock.calls[0]?.[0] as
      ((token: { data: string }) => void) | undefined;

    listener?.({ data: "ExponentPushToken[failed-refresh]" });

    await vi.waitFor(() => {
      expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
    });

    await Promise.resolve();

    expect(mocks.secureData.get("rentmate.push.android.expo-token.user-a")).toBe(
      "ExponentPushToken[test-device]",
    );
    expect(mocks.secureSetItemAsync).toHaveBeenCalledTimes(1);
  });

  it("removes the token listener when the active account signs out", async () => {
    grantConsent("user-a");
    const { registerPushDevice, stopPushTokenListener } = await loadModule();
    const session = makeSession("user-a");

    await registerPushDevice(session);
    stopPushTokenListener(session);

    expect(mocks.removeListener).toHaveBeenCalledTimes(1);
  });

  it("unregisters using the cached token even when notification permission is revoked", async () => {
    grantConsent("user-a");
    const { registerPushDevice, unregisterPushDevice } = await loadModule();
    const session = makeSession("user-a");

    await registerPushDevice(session);

    mocks.getPermissionsAsync.mockClear();
    mocks.getPermissionsAsync.mockResolvedValue({ granted: false });

    await unregisterPushDevice(session);

    expect(mocks.getPermissionsAsync).not.toHaveBeenCalled();
    expect(mocks.apiRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        token: "access-user-a",
        method: "DELETE",
        path: "/api/v1/push/devices",
        body: {
          platform: "android",
          token: "ExponentPushToken[test-device]",
        },
      }),
    );
    expect(mocks.secureData.has("rentmate.push.android.expo-token.user-a")).toBe(false);
  });

  it("retains the cached token when server-side unregister fails", async () => {
    grantConsent("user-a");
    mocks.apiRequest
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error("server unavailable"));

    const { registerPushDevice, unregisterPushDevice } = await loadModule();
    const session = makeSession("user-a");

    await registerPushDevice(session);
    await unregisterPushDevice(session);

    expect(mocks.secureData.get("rentmate.push.android.expo-token.user-a")).toBe(
      "ExponentPushToken[test-device]",
    );
    expect(mocks.secureDeleteItemAsync).not.toHaveBeenCalled();
  });

  it("does not register account A's token after account B takes over during registration", async () => {
    grantConsent("user-a");
    grantConsent("user-b");
    let resolveFirstToken!: (value: { data: string }) => void;

    mocks.getExpoPushTokenAsync
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstToken = resolve;
          }),
      )
      .mockResolvedValueOnce({
        data: "ExponentPushToken[user-b-device]",
      });

    const { registerPushDevice } = await loadModule();

    const registrationA = registerPushDevice(makeSession("user-a"));

    await vi.waitFor(() => {
      expect(mocks.getExpoPushTokenAsync).toHaveBeenCalledTimes(1);
    });

    const registrationB = registerPushDevice(makeSession("user-b"));

    resolveFirstToken({
      data: "ExponentPushToken[user-a-device]",
    });

    await Promise.all([registrationA, registrationB]);

    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.apiRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        token: "access-user-b",
        method: "POST",
        body: {
          platform: "android",
          token: "ExponentPushToken[user-b-device]",
        },
      }),
    );
    expect(mocks.secureData.get("rentmate.push.android.expo-token.user-b")).toBe(
      "ExponentPushToken[user-b-device]",
    );
  });

  it("waits for an in-flight registration POST before sign-out DELETE cleanup", async () => {
    grantConsent("user-a");
    let resolvePost!: (value: { ok: boolean }) => void;

    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePost = resolve;
        }),
    );

    const { registerPushDevice, stopPushTokenListener, unregisterPushDevice } = await loadModule();

    const session = makeSession("user-a");
    const registration = registerPushDevice(session);

    await vi.waitFor(() => {
      expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    });

    stopPushTokenListener(session);
    const cleanup = unregisterPushDevice(session);

    // DELETE must wait while the original POST is still pending.
    await Promise.resolve();
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);

    resolvePost({ ok: true });
    await Promise.all([registration, cleanup]);

    expect(mocks.apiRequest.mock.calls.map((call) => call[0].method)).toEqual(["POST", "DELETE"]);

    expect(mocks.apiRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        token: "access-user-a",
        method: "DELETE",
        body: {
          platform: "android",
          token: "ExponentPushToken[test-device]",
        },
      }),
    );

    expect(mocks.secureData.has("rentmate.push.android.expo-token.user-a")).toBe(false);
  });

  it("reports explicit opt-in as unsuccessful when server registration fails", async () => {
    mocks.apiRequest.mockRejectedValueOnce(new Error("network unavailable"));

    const { enablePushNotifications } = await loadModule();
    const enabled = await enablePushNotifications(makeSession("user-a"));

    expect(enabled).toBe(false);
    // Consent remains saved so a later authenticated session can retry.
    expect(mocks.secureData.get("rentmate.push.android.consent.user-a")).toBe("enabled");
    expect(mocks.addPushTokenListener).not.toHaveBeenCalled();
  });

  it("retries pending server deletion during restoration with disabled consent", async () => {
    grantConsent("user-a");

    mocks.apiRequest
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error("server unavailable"))
      .mockResolvedValueOnce({ ok: true });

    const { registerPushDevice, stopPushTokenListener, unregisterPushDevice } = await loadModule();

    const session = makeSession("user-a");

    await registerPushDevice(session);
    stopPushTokenListener(session);

    // Match the real opt-out order: save disabled consent before DELETE.
    mocks.secureData.set("rentmate.push.android.consent.user-a", "disabled");

    expect(await unregisterPushDevice(session)).toBe(false);
    expect(mocks.secureData.get("rentmate.push.android.expo-token.user-a")).toBe(
      "ExponentPushToken[test-device]",
    );

    // Session restoration must retry the failed DELETE without prompting.
    expect(await registerPushDevice(session)).toBe(false);

    expect(mocks.apiRequest).toHaveBeenCalledTimes(3);
    expect(mocks.apiRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        token: "access-user-a",
        method: "DELETE",
        path: "/api/v1/push/devices",
        body: {
          platform: "android",
          token: "ExponentPushToken[test-device]",
        },
      }),
    );
    expect(mocks.secureData.has("rentmate.push.android.expo-token.user-a")).toBe(false);
    expect(mocks.requestPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe("Android push cleanup: sign-out, account switch, refresh and overlap", () => {
  const key = (userId: string) => `rentmate.push.android.expo-token.${userId}`;
  const staleKey = (userId: string) => `rentmate.push.android.stale-token.${userId}`;
  const calls = () =>
    mocks.apiRequest.mock.calls.map((call) => `${call[0].method} ${call[0].token} ${call[0].body?.token}`);

  it("removes the device with the still-valid session before sign-out", async () => {
    grantConsent("user-a");
    const { registerPushDevice, unregisterBeforeSignOut } = await loadModule();
    const session = makeSession("user-a");
    await registerPushDevice(session);
    mocks.apiRequest.mockClear();

    await expect(unregisterBeforeSignOut(session)).resolves.toBe(true);

    expect(calls()).toEqual(["DELETE access-user-a ExponentPushToken[test-device]"]);
    expect(mocks.secureData.has(key("user-a"))).toBe(false);
    expect(mocks.removeListener).toHaveBeenCalled();
  });

  it("bounds sign-out cleanup so a stalled request cannot hold sign-out, and keeps the token for retry", async () => {
    grantConsent("user-a");
    const { registerPushDevice, unregisterBeforeSignOut } = await loadModule();
    const session = makeSession("user-a");
    await registerPushDevice(session);
    mocks.apiRequest.mockImplementationOnce(() => new Promise(() => undefined));

    vi.useFakeTimers();
    try {
      const cleanup = unregisterBeforeSignOut(session, 5000);
      await vi.advanceTimersByTimeAsync(5000);
      await expect(cleanup).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
    expect(mocks.secureData.get(key("user-a"))).toBe("ExponentPushToken[test-device]");
  });

  it("keeps the cached token after failed sign-out cleanup and retries it at the next sign-in", async () => {
    grantConsent("user-a");
    const { registerPushDevice, unregisterBeforeSignOut, disablePushNotifications } = await loadModule();
    const session = makeSession("user-a");
    await registerPushDevice(session);
    mocks.apiRequest.mockRejectedValueOnce(new Error("offline"));

    await expect(unregisterBeforeSignOut(session)).resolves.toBe(false);
    expect(mocks.secureData.get(key("user-a"))).toBe("ExponentPushToken[test-device]");

    // Next sign-in of the same user without consent: the pending deletion is retried, never a registration.
    mocks.apiRequest.mockClear();
    mocks.apiRequest.mockResolvedValue({ ok: true });
    await disablePushNotifications(session).catch(() => undefined);
    await registerPushDevice(session);
    expect(calls()).toContain("DELETE access-user-a ExponentPushToken[test-device]");
    expect(calls().some((c) => c.startsWith("POST"))).toBe(false);
    expect(mocks.secureData.has(key("user-a"))).toBe(false);
  });

  it("account switch: removes A's device with A's session before registering it to B", async () => {
    grantConsent("user-a");
    grantConsent("user-b");
    const { registerPushDevice, stopPushTokenListener, unregisterPushDevice } = await loadModule();
    const a = makeSession("user-a");
    const b = makeSession("user-b");
    await registerPushDevice(a);
    mocks.apiRequest.mockClear();

    stopPushTokenListener(a);
    const cleanupA = unregisterPushDevice(a);
    const registerB = registerPushDevice(b);
    await Promise.all([cleanupA, registerB]);

    expect(calls()).toEqual([
      "DELETE access-user-a ExponentPushToken[test-device]",
      "POST access-user-b ExponentPushToken[test-device]",
    ]);
    expect(mocks.secureData.has(key("user-a"))).toBe(false);
    expect(mocks.secureData.get(key("user-b"))).toBe("ExponentPushToken[test-device]");
  });

  it("account switch with failed cleanup keeps A's pending token under A only, never under B's session", async () => {
    grantConsent("user-a");
    grantConsent("user-b");
    const { registerPushDevice, stopPushTokenListener, unregisterPushDevice } = await loadModule();
    const a = makeSession("user-a");
    const b = makeSession("user-b");
    await registerPushDevice(a);
    mocks.apiRequest.mockClear();
    mocks.apiRequest.mockRejectedValueOnce(new Error("offline"));

    stopPushTokenListener(a);
    await expect(unregisterPushDevice(a)).resolves.toBe(false);
    await registerPushDevice(b);

    expect(mocks.secureData.get(key("user-a"))).toBe("ExponentPushToken[test-device]");
    expect(mocks.secureData.get(key("user-b"))).toBe("ExponentPushToken[test-device]");
    // B's session is only ever used for B's own registration.
    expect(calls().filter((c) => c.includes("access-user-b"))).toEqual([
      "POST access-user-b ExponentPushToken[test-device]",
    ]);
  });

  it("token refresh registers the new token first, then removes the old one, with the same account", async () => {
    grantConsent("user-a");
    const { registerPushDevice } = await loadModule();
    await registerPushDevice(makeSession("user-a"));
    const listener = mocks.addPushTokenListener.mock.calls[0]?.[0] as (token: { data: string }) => void;

    listener({ data: "ExponentPushToken[rotated-device]" });
    await vi.waitFor(() => expect(mocks.apiRequest).toHaveBeenCalledTimes(3));

    expect(calls()).toEqual([
      "POST access-user-a ExponentPushToken[test-device]",
      "POST access-user-a ExponentPushToken[rotated-device]",
      "DELETE access-user-a ExponentPushToken[test-device]",
    ]);
    expect(mocks.secureData.get(key("user-a"))).toBe("ExponentPushToken[rotated-device]");
    expect(mocks.secureData.has(staleKey("user-a"))).toBe(false);
  });

  it("token refresh keeps a failed old-token removal and retries it on the next registration", async () => {
    grantConsent("user-a");
    const { registerPushDevice } = await loadModule();
    const session = makeSession("user-a");
    await registerPushDevice(session);
    const listener = mocks.addPushTokenListener.mock.calls[0]?.[0] as (token: { data: string }) => void;
    mocks.apiRequest.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error("offline"));

    listener({ data: "ExponentPushToken[rotated-device]" });
    await vi.waitFor(() =>
      expect(mocks.secureData.get(staleKey("user-a"))).toBe("ExponentPushToken[test-device]"),
    );

    mocks.apiRequest.mockClear();
    mocks.getExpoPushTokenAsync.mockResolvedValue({ data: "ExponentPushToken[rotated-device]" });
    await registerPushDevice(session);

    expect(calls()).toContain("DELETE access-user-a ExponentPushToken[test-device]");
    expect(mocks.secureData.has(staleKey("user-a"))).toBe(false);
    expect(mocks.secureData.get(key("user-a"))).toBe("ExponentPushToken[rotated-device]");
  });

  it("never records a push token in diagnostics", async () => {
    grantConsent("user-a");
    const { registerPushDevice, unregisterBeforeSignOut } = await loadModule();
    const session = makeSession("user-a");
    await registerPushDevice(session);
    const listener = mocks.addPushTokenListener.mock.calls[0]?.[0] as (token: { data: string }) => void;
    mocks.apiRequest.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error("offline"));
    listener({ data: "ExponentPushToken[rotated-device]" });
    await vi.waitFor(() => expect(mocks.secureData.has(staleKey("user-a"))).toBe(true));
    await unregisterBeforeSignOut(session);

    expect(JSON.stringify(mocks.record.mock.calls)).not.toMatch(/ExponentPushToken|access-user/);
  });
});
