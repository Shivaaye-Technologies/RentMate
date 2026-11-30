/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** Public VAPID key used by the browser to subscribe to Web Push. */
  readonly VITE_WEB_PUSH_PUBLIC_KEY?: string;
  readonly VITE_SUPABASE_URL?: string;
  /** Publishable (anon) key. Safe in the browser: RLS protects the data. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
