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
  /** Public, write-only error ingest URL (https). Unset: browser error monitoring is off. Never a secret. */
  readonly VITE_MONITORING_URL?: string;
  /** Release name shown with error reports (for example the commit). */
  readonly VITE_RELEASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
