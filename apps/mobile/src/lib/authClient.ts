/** Supabase client for email/password and Google sign-in, and the app links that finish them. */
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import {
  AUTH_CALLBACK_PATH,
  AUTH_RESET_PATH,
  type AuthClient,
  type GoogleOptions,
  type OpenAuthSession,
} from "./auth";
import { configResult, supabase } from "./supabase";

export const authClient: AuthClient | null = supabase;
/** rentmate://auth/callback (email confirmation and Google OAuth); a Supabase Auth redirect URL. */
export const callbackUrl = () => Linking.createURL(AUTH_CALLBACK_PATH);
/** rentmate://auth/reset (password reset emails); a Supabase Auth redirect URL. */
export const resetUrl = () => Linking.createURL(AUTH_RESET_PATH);

/**
 * Opens Google in an Android Custom Tab authentication session and resolves with the rentmate://auth/callback URL it
 * returns to ({ type: "success", url }), or { type: "dismiss" | "cancel" } when the member closes it. (No
 * showInRecents: with expo-web-browser's default proxy activity it has no effect on Android; seventh review.)
 */
export const openAuthSession: OpenAuthSession = (url, redirectUrl) =>
  WebBrowser.openAuthSessionAsync(url, redirectUrl);

/** The Google sign-in settings both auth screens use: the configured project's origin and closing a stuck session. */
export const googleOptions: GoogleOptions = {
  authOrigin: configResult.ok ? configResult.config.supabaseUrl : undefined,
  cancel: () => WebBrowser.dismissAuthSession(),
};
