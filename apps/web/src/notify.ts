// Browser notifications. These only appear while RentMate is open in a tab
// (for example in the background). There is no push service yet, so nothing
// arrives when the site is closed, and the app says so.

import { apiBaseUrl } from "./api";
import { supabase } from "./supabase";

export type Permission = "unsupported" | "default" | "granted" | "denied";

export function notificationPermission(): Permission {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission as Permission;
}

/** Asks the browser for permission. Only call this from a button the person pressed. */
export async function requestNotificationPermission(): Promise<Permission> {
  if (notificationPermission() === "unsupported") return "unsupported";
  try {
    return (await Notification.requestPermission()) as Permission;
  } catch {
    return notificationPermission();
  }
}

/** Shows a system notification when allowed and the tab isn't in front. */
export function showAlert(text: string): boolean {
  if (notificationPermission() !== "granted" || typeof document === "undefined" || !document.hidden)
    return false;
  try {
    new Notification("RentMate", { body: text, tag: text, icon: "/favicon.svg" });
    return true;
  } catch {
    // Some Android browsers only allow notifications from a service worker.
    return false;
  }
}

function vapidBytes(value: string): Uint8Array {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

/** Requests permission, subscribes this browser, and registers it to the signed-in owner. */
export async function enableWebPush(): Promise<Permission> {
  const permission = await requestNotificationPermission();
  if (permission !== "granted") return permission;
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return "unsupported";
  const vapid = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY?.trim();
  if (!vapid) throw new Error("Browser push is not configured on this website yet.");
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Please sign in again before enabling notifications.");
  const registration = await navigator.serviceWorker.register("/sw.js");
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: vapidBytes(vapid).buffer as ArrayBuffer,
    }));
  const response = await fetch(apiBaseUrl() + "/api/v1/push/devices", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ platform: "web", subscription: subscription.toJSON() }),
  });
  if (!response.ok) throw new Error("Could not register this browser with RentMate. Please try again.");
  return "granted";
}

/**
 * Disables this browser's push subscription. Call before signing out so the
 * authenticated API can remove the endpoint from the current account.
 * The local browser subscription is revoked even if the API is unavailable;
 * in that case the server-side row is inert and the provider will later report
 * the endpoint as expired.
 */
export async function disableWebPush(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;

  // Stop delivery to this browser immediately, including when the API is offline.
  const serialized = subscription.toJSON();
  const unsubscribed = await subscription.unsubscribe();
  if (!unsubscribed) throw new Error("Could not disable browser notifications in this browser.");

  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    // The local endpoint is already revoked; no authenticated owner remains to clean up.
    return;
  }

  // Sign-out waits for this request, so a stalled network must not hold it for the browser's own (minutes-long)
  // fetch timeout. The local subscription is already gone, so a row left behind is inert (see above).
  const response = await fetch(apiBaseUrl() + "/api/v1/push/devices", {
    method: "DELETE",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ platform: "web", subscription: serialized }),
    signal: AbortSignal.timeout(DEVICE_REVOKE_TIMEOUT_MS),
  });
  if (!response.ok)
    throw new Error(
      "Browser notifications are disabled here, but RentMate could not remove the old device record.",
    );
}

/** Upper bound on how long sign-out waits for the server to forget this browser's push device. */
export const DEVICE_REVOKE_TIMEOUT_MS = 5000;
