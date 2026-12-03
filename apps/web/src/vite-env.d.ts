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
  /** Official Google Play listing. Shown only if it is the listing of com.shivaayetechnologies.rentmate. */
  readonly VITE_ANDROID_PLAY_URL?: string;
  /** Verified signed release APK (this site's /downloads/ or the official GitHub release). Never an internal build. */
  readonly VITE_ANDROID_APK_URL?: string;
  readonly VITE_ANDROID_APK_SHA256?: string;
  readonly VITE_ANDROID_APK_VERSION?: string;
  /** "true" only after the exact APK was verified (release signature and hash). */
  readonly VITE_ANDROID_APK_VERIFIED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
