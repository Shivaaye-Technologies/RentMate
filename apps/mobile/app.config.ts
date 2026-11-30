import type { ExpoConfig } from "expo/config";

/**
 * RentMate Android app configuration (Expo SDK 58).
 *
 * Package id: com.shivaayetechnologies.rentmate — approved by the founder as permanent (2026-11-20). It cannot change
 * after the first Google Play upload, so it is a constant (no environment override) and a test pins it.
 *
 * Only public values reach the app: EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY (publishable) and
 * EXPO_PUBLIC_API_URL. Server secrets (LiveKit key/secret, service role key) never belong here.
 */
/** The permanent Android application id (also the applicationId and the namespace of the native project). */
export const ANDROID_PACKAGE = "com.shivaayetechnologies.rentmate";
/** Custom URL scheme for app links such as rentmate://auth/callback. */
export const URL_SCHEME = "rentmate";
/** Expo organization that owns the EAS project (required for an organization-owned project). Not a secret. */
export const EXPO_OWNER = "shivaaye-technologies";
/** EAS project "rentmate" (created by the founder, 2026-11-20). An identifier, not a secret. */
export const EAS_PROJECT_ID = "8b134aa5-6f2c-4741-90d9-05d03dae3662";

const config: ExpoConfig = {
  name: "RentMate",
  slug: "rentmate",
  owner: EXPO_OWNER,
  scheme: URL_SCHEME,
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  platforms: ["android"],
  android: {
    package: ANDROID_PACKAGE,
    // EAS remote appVersionSource owns Android versionCode; do not set a local versionCode here.
    // LiveKit calls and live rooms need camera and microphone. Android prompts at runtime before publishing.
    permissions: ["android.permission.CAMERA", "android.permission.RECORD_AUDIO"],
    blockedPermissions: [
      "android.permission.ACCESS_FINE_LOCATION",
      "android.permission.ACCESS_COARSE_LOCATION",
      "android.permission.ACCESS_BACKGROUND_LOCATION",
      "android.permission.READ_CONTACTS",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.SYSTEM_ALERT_WINDOW",
    ],
  },
  plugins: [
    "expo-router",
    "expo-notifications",
    ["@livekit/react-native-expo-plugin", { android: { audioType: "communication" } }],
    "@config-plugins/react-native-webrtc",
    [
      "expo-image-picker",
      {
        photosPermission: "Allow RentMate to choose profile photos.",
        cameraPermission: "Allow RentMate to use your camera for opt-in calls and live video.",
        microphonePermission: "Allow RentMate to use your microphone for opt-in calls and live audio.",
      },
    ],
    // Google Play Billing (sandbox token packs and the monthly plan). Pinned to the Play store so the APK links only the
    // Play Billing library. Purchases are verified and consumed by the API, never trusted on the device.
    ["expo-iap", { android: { store: "play" } }],
    // Keystore-encrypted session values cannot be decrypted after a restore, so they are excluded from backups.
    ["expo-secure-store", { configureAndroidBackup: true }],
    [
      "expo-build-properties",
      {
        // Compile against API 37: Expo SDK 58 / React Native 0.88 libraries are built for it (their AAR metadata
        // requires compileSdk 37; RN 0.88's version catalog uses compile 37 / target 36 / min 24).
        // Target stays at API 36, Google Play's requirement since 2026-08-31; moving the target to 37 needs a
        // separate compatibility and Play policy review.
        android: {
          compileSdkVersion: 37,
          targetSdkVersion: 36,
          minSdkVersion: 24,
          // Release builds are shrunk by R8. WebRTC (LiveKit's fork and react-native-webrtc) calls these classes from
          // native code by name, so they must be kept. `JniZeroJni` is generated at build time and is absent from
          // LiveKit's published library, so R8 is told not to fail on it.
          extraProguardRules: [
            "-keep class livekit.org.webrtc.** { *; }",
            "-keep class livekit.org.jni_zero.** { *; }",
            "-dontwarn livekit.org.jni_zero.JniZeroJni",
            "-keep class io.livekit.android.** { *; }",
            "-keep class org.webrtc.** { *; }",
            "-keep class com.oney.WebRTCModule.** { *; }",
          ].join("\n"),
        },
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: {
    // Links this app to the EAS project shivaaye-technologies/rentmate.
    eas: { projectId: EAS_PROJECT_ID },
  },
};

export default config;
