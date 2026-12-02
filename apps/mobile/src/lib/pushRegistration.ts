import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { Session } from "@supabase/supabase-js";
import { apiBaseUrl } from "./supabase";
import { apiRequest } from "./api";
import { record } from "./diagnostics";

const DEVICE_PATH = "/api/v1/push/devices" as const;
const PUSH_TOKEN_KEY_PREFIX = "rentmate.push.android.expo-token.";

function tokenKey(userId: string): string {
  return `${PUSH_TOKEN_KEY_PREFIX}${userId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}
const STALE_TOKEN_KEY_PREFIX = "rentmate.push.android.stale-token.";

function staleKey(userId: string): string {
  return `${STALE_TOKEN_KEY_PREFIX}${userId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

/** Upper bound on how long sign-out waits for push cleanup while the session is still valid. */
export const SIGN_OUT_CLEANUP_TIMEOUT_MS = 5000;
const CONSENT_KEY_PREFIX = "rentmate.push.android.consent.";

function consentKey(userId: string): string {
  return `${CONSENT_KEY_PREFIX}${userId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

let activeSession: Session | null = null;
let tokenListener: Notifications.Subscription | null = null;
let registrationInFlight: { userId: string; promise: Promise<boolean> } | null = null;

// Serialize POST and DELETE operations so cleanup cannot be overtaken by
// a registration that was already in progress.
let deviceOperationQueue: Promise<void> = Promise.resolve();

function serializeDeviceOperation<T>(operation: () => Promise<T>): Promise<T> {
  const result = deviceOperationQueue.then(operation, operation);
  deviceOperationQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function projectId(): string | undefined {
  return (
    Constants.easConfig?.projectId ?? (Constants.expoConfig?.extra?.eas?.projectId as string | undefined)
  );
}

async function getDeviceToken(prompt: boolean): Promise<string | null> {
  if (Platform.OS !== "android") return null;

  await Notifications.setNotificationChannelAsync("default", {
    name: "RentMate notifications",
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    sound: "default",
  });

  let permission = await Notifications.getPermissionsAsync();

  if (!permission.granted && prompt) {
    permission = await Notifications.requestPermissionsAsync();
  }

  if (!permission.granted) {
    record("auth", "push permission not granted");
    return null;
  }

  const id = projectId();
  if (!id) {
    record("auth", "push registration missing project configuration");
    return null;
  }

  const result = await Notifications.getExpoPushTokenAsync({ projectId: id });
  return result.data;
}

async function deleteDeviceToken(session: Session, token: string): Promise<void> {
  await apiRequest({
    base: apiBaseUrl,
    token: session.access_token,
    method: "DELETE",
    path: DEVICE_PATH,
    body: { platform: "android", token },
  });
}

/**
 * Registers `token` for the session's account. With `replacePrevious` (token refresh), the previously cached token
 * is removed from the server after the new one is registered, so the account does not keep a stale device. If that
 * removal fails, the old token is kept under the stale key and retried on the next registration.
 */
async function sendRegistration(session: Session, token: string, replacePrevious = false): Promise<boolean> {
  return serializeDeviceOperation(async () => {
    // A queued operation must not register after sign-out or account switch.
    if (activeSession?.user.id !== session.user.id) return false;

    const previous = replacePrevious
      ? await SecureStore.getItemAsync(tokenKey(session.user.id)).catch(() => null)
      : null;

    await apiRequest({
      base: apiBaseUrl,
      token: session.access_token,
      method: "POST",
      path: DEVICE_PATH,
      body: { platform: "android", token },
    });

    // Cache even if sign-out happened during the POST. The queued DELETE
    // needs this exact token to clean up the registration that just succeeded.
    await SecureStore.setItemAsync(tokenKey(session.user.id), token);
    record("auth", "Android push device registered");

    if (previous && previous !== token) {
      try {
        await deleteDeviceToken(session, previous);
        record("auth", "Android push previous token removed");
      } catch {
        await SecureStore.setItemAsync(staleKey(session.user.id), previous).catch(() => undefined);
        record("auth", "Android push previous token removal failed; will retry");
      }
    }
    return true;
  });
}

/** Retries removal of a token kept after a failed refresh cleanup. Never removes the currently cached token. */
async function removeStaleToken(session: Session): Promise<boolean> {
  return serializeDeviceOperation(async () => {
    const stale = await SecureStore.getItemAsync(staleKey(session.user.id)).catch(() => null);
    if (!stale) return true;

    const current = await SecureStore.getItemAsync(tokenKey(session.user.id)).catch(() => null);
    if (stale !== current) {
      try {
        await deleteDeviceToken(session, stale);
      } catch {
        record("auth", "Android push stale token removal failed; will retry");
        return false;
      }
    }
    await SecureStore.deleteItemAsync(staleKey(session.user.id)).catch(() => undefined);
    record("auth", "Android push stale token removed");
    return true;
  });
}

export async function unregisterPushDevice(session: Session, cachedTokenOnly = false): Promise<boolean> {
  try {
    return await serializeDeviceOperation(async () => {
      let token: string | null;

      try {
        // Read inside the queue so this sees any registration that completed
        // immediately before the cleanup operation.
        token = await SecureStore.getItemAsync(tokenKey(session.user.id));
      } catch {
        record("auth", "Android push token cache read failed");
        return false;
      }

      // Disabled-consent restoration must never obtain a fresh token.
      if (!token && cachedTokenOnly) return true;

      // Permission may have been revoked. Prefer the cached token.
      if (!token) {
        token = await getDeviceToken(false);
      }

      // No cached or obtainable token means there is nothing to delete.
      if (!token) return true;

      await deleteDeviceToken(session, token);

      // Delete local cache only after the server confirms exact removal.
      await SecureStore.deleteItemAsync(tokenKey(session.user.id));
      record("auth", "Android push device unregistered");
      return true;
    });
  } catch {
    record("auth", "Android push device cleanup failed");
    return false;
  }
}

export async function registerPushDevice(session: Session): Promise<boolean> {
  activeSession = session;

  // Reuse an in-flight registration only when it actually registered.
  if (registrationInFlight) {
    const pending = registrationInFlight;
    const pendingRegistered = await pending.promise;

    if (pending.userId === session.user.id && pendingRegistered) return true;
    if (activeSession?.user.id !== session.user.id) return false;
  }

  const promise = (async (): Promise<boolean> => {
    try {
      const consent = await SecureStore.getItemAsync(consentKey(session.user.id));

      if (consent !== "enabled") {
        tokenListener?.remove();
        tokenListener = null;

        // Retry any pending server-side deletion from a previous failed
        // opt-out or sign-out. This never prompts for notification permission.
        await unregisterPushDevice(session, true);
        await removeStaleToken(session);
        return false;
      }

      const token = await getDeviceToken(false);
      if (!token) return false;

      // Do not enqueue a registration after sign-out or account switch.
      if (activeSession?.user.id !== session.user.id) return false;

      const registered = await sendRegistration(session, token);
      // Retry removal of a token left behind by a failed refresh cleanup.
      if (registered) await removeStaleToken(session);
      return registered;
    } catch {
      record("auth", "Android push registration failed");
      return false;
    }
  })();

  registrationInFlight = { userId: session.user.id, promise };

  let registered = false;
  try {
    registered = await promise;
  } finally {
    if (registrationInFlight?.promise === promise) {
      registrationInFlight = null;
    }
  }

  if (activeSession?.user.id !== session.user.id) return false;

  if (!registered) {
    tokenListener?.remove();
    tokenListener = null;
    return false;
  }

  if (!tokenListener) {
    tokenListener = Notifications.addPushTokenListener((next) => {
      const current = activeSession;
      if (!current) return;

      void sendRegistration(current, next.data, true).catch(() => {
        record("auth", "Android push token refresh registration failed");
      });
    });
  }

  return true;
}

/**
 * Call before supabase.auth.signOut(), while the session can still authenticate the DELETE. Removes the cached device
 * and any stale token. Bounded by `timeoutMs`, so a stalled network never holds sign-out; on timeout or failure the
 * cached token is kept and retried at the next sign-in (and the SIGNED_OUT handler tries once more).
 */
export async function unregisterBeforeSignOut(
  session: Session,
  timeoutMs = SIGN_OUT_CLEANUP_TIMEOUT_MS,
): Promise<boolean> {
  stopPushTokenListener(session);

  const cleanup = (async () => {
    const removed = await unregisterPushDevice(session, true);
    const staleRemoved = await removeStaleToken(session).catch(() => false);
    return removed && staleRemoved;
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      record("auth", "Android push cleanup before sign-out timed out");
      resolve(false);
    }, timeoutMs);
  });

  try {
    return await Promise.race([cleanup, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function stopPushTokenListener(session: Session): void {
  if (activeSession?.user.id !== session.user.id) return;

  activeSession = null;
  tokenListener?.remove();
  tokenListener = null;
}

/** Returns the user's explicit, per-account notification consent. */
export async function isPushNotificationsEnabled(session: Session): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(consentKey(session.user.id))) === "enabled";
  } catch {
    return false;
  }
}

/** Called only after the user explicitly chooses Enable in Settings. */
export async function enablePushNotifications(session: Session): Promise<boolean> {
  if (Platform.OS !== "android") return false;

  try {
    await Notifications.setNotificationChannelAsync("default", {
      name: "RentMate notifications",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      sound: "default",
    });

    let permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) {
      permission = await Notifications.requestPermissionsAsync();
    }

    if (!permission.granted) {
      record("auth", "push permission not granted after explicit opt-in");
      return false;
    }

    await SecureStore.setItemAsync(consentKey(session.user.id), "enabled");
    return await registerPushDevice(session);
  } catch {
    record("auth", "Android push opt-in failed");
    return false;
  }
}

/** Disables future registration before attempting server-side token cleanup. */
export async function disablePushNotifications(session: Session): Promise<void> {
  if (activeSession?.user.id === session.user.id) {
    stopPushTokenListener(session);
  }

  try {
    await SecureStore.setItemAsync(consentKey(session.user.id), "disabled");
  } catch {
    record("auth", "push consent cleanup failed");
    throw new Error("Could not save notification preference");
  }

  await unregisterPushDevice(session);
}
