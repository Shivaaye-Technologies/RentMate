/**
 * The Supabase auth settings the Android app uses (src/lib/supabase.ts adds only the SecureStore storage and the
 * bounded fetch). Kept in a module with no React Native imports so the real-SDK tests (src/test/authRealSdk.test.ts)
 * build their client from exactly these settings instead of a copy.
 */
export const SUPABASE_AUTH_OPTIONS = {
  persistSession: true,
  autoRefreshToken: true,
  detectSessionInUrl: false,
  flowType: "pkce",
  // Every PKCE redirect (sign-up confirmation, password reset, Google) carries its own flow id (sb_flow_id), so a link
  // always finishes with the verifier of the flow that sent it, even after another flow was started. REQUIRES the
  // Supabase redirect allow-list to use wildcards (rentmate://auth/callback**, rentmate://auth/reset**): an exact entry
  // stops matching once the parameter is added (docs/AUTH_REDIRECT_SETTINGS.md). Needs supabase-js 2.119 or later.
  experimental: { appendPkceFlowIdToRedirects: true },
} as const;
