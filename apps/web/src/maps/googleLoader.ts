/**
 * Loads the Maps JavaScript API once, with the browser key (restrict it by HTTP referrer to the RentMate web domains
 * and to the Maps JavaScript API only). Returns null when no key is configured, so callers can show lists without a
 * map instead of a broken map.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type GoogleNs = any;

let loading: Promise<GoogleNs> | null = null;

export function browserMapsKey(env: ImportMetaEnv = import.meta.env): string | null {
  const k = env.VITE_GOOGLE_MAPS_BROWSER_KEY?.trim();
  return k ? k : null;
}

export function loadGoogleMaps(key: string | null = browserMapsKey()): Promise<GoogleNs | null> {
  if (!key) return Promise.resolve(null);
  const w = window as unknown as { google?: GoogleNs; __rentmateMapsReady?: () => void };
  if (w.google?.maps?.Map) return Promise.resolve(w.google);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    w.__rentmateMapsReady = () => resolve(w.google);
    const s = document.createElement("script");
    const q = new URLSearchParams({
      key,
      v: "weekly",
      loading: "async",
      libraries: "marker",
      region: "IN",
      callback: "__rentmateMapsReady",
    });
    s.src = `https://maps.googleapis.com/maps/api/js?${q.toString()}`;
    s.async = true;
    s.onerror = () => {
      loading = null;
      reject(new Error("The map could not load."));
    };
    document.head.appendChild(s);
  });
  return loading;
}
