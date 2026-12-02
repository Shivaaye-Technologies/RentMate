/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** Public VAPID key used by the browser to subscribe to Web Push. */
  readonly VITE_WEB_PUSH_PUBLIC_KEY?: string;
  readonly VITE_SUPABASE_URL?: string;
  /** Publishable (anon) key. Safe in the browser: RLS protects the data. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Maps JavaScript API key: restricted by HTTP referrer to the web domains and to the Maps JavaScript API only. */
  readonly VITE_GOOGLE_MAPS_BROWSER_KEY?: string;
  /** Optional Map ID for vector maps with Advanced Markers. */
  readonly VITE_GOOGLE_MAPS_MAP_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
