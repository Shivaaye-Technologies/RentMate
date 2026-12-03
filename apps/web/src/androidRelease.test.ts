import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ANDROID_PACKAGE,
  PLAY_STORE_URL,
  androidDownload,
  isOfficialApkUrl,
  isOfficialPlayUrl,
} from "./androidRelease";
import { AndroidDownload } from "./components/AndroidDownload";

const SHA = "a".repeat(64);
const verified = (url: string) => ({
  VITE_ANDROID_APK_URL: url,
  VITE_ANDROID_APK_SHA256: SHA,
  VITE_ANDROID_APK_VERSION: "1.0.0",
  VITE_ANDROID_APK_VERIFIED: "true",
});

describe("Android download link", () => {
  it("uses the same permanent package id as the Android app", () => {
    const cfg = readFileSync(join(__dirname, "..", "..", "mobile", "app.config.ts"), "utf8");
    expect(cfg).toContain(`export const ANDROID_PACKAGE = "${ANDROID_PACKAGE}";`);
  });

  it("shows 'coming soon' when nothing is configured", () => {
    expect(androidDownload({})).toEqual({ kind: "soon" });
    const html = renderToStaticMarkup(createElement(AndroidDownload, { download: androidDownload({}) }));
    expect(html).toContain("Android app coming soon");
    expect(html).not.toMatch(/href=/);
  });

  it("accepts only the official Play listing of RentMate", () => {
    expect(isOfficialPlayUrl(PLAY_STORE_URL)).toBe(true);
    expect(isOfficialPlayUrl(`${PLAY_STORE_URL}&hl=en_IN`)).toBe(true);
    for (const bad of [
      "http://play.google.com/store/apps/details?id=com.shivaayetechnologies.rentmate",
      "https://play.google.com/store/apps/details?id=com.other.app",
      "https://play.google.com.evil.example/store/apps/details?id=com.shivaayetechnologies.rentmate",
      "https://play.google.com/store/apps/details?id=com.shivaayetechnologies.rentmate&id=x",
      "https://play.google.com/apps/testing/com.shivaayetechnologies.rentmate",
      "not a url",
    ])
      expect(isOfficialPlayUrl(bad), bad).toBe(false);
    expect(androidDownload({ VITE_ANDROID_PLAY_URL: PLAY_STORE_URL })).toEqual({
      kind: "play",
      url: PLAY_STORE_URL,
    });
  });

  it("links a direct APK only when verified, hashed, versioned and from an official location", () => {
    const site = "https://rentmate.example";
    expect(androidDownload(verified("/downloads/rentmate-1.0.0.apk"), site).kind).toBe("apk");
    expect(androidDownload(verified(`${site}/downloads/rentmate-1.0.0.apk`), site).kind).toBe("apk");
    const gh =
      "https://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate-1.0.0.apk";
    expect(androidDownload(verified(gh), site).kind).toBe("apk");

    expect(androidDownload({ ...verified(gh), VITE_ANDROID_APK_VERIFIED: "false" }, site).kind).toBe("soon");
    expect(androidDownload({ ...verified(gh), VITE_ANDROID_APK_SHA256: "abc" }, site).kind).toBe("soon");
    expect(androidDownload({ ...verified(gh), VITE_ANDROID_APK_VERSION: "latest" }, site).kind).toBe("soon");
    for (const bad of [
      "https://expo.dev/artifacts/eas/abc.apk",
      "https://drive.google.com/file/d/abc/view",
      "/downloads/rentmate-internal.apk",
      "/downloads/rentmate-preview-1.0.0.apk",
      "https://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate-staging.apk",
      "https://github.com/someone/RentMate/releases/download/v1.0.0/rentmate.apk",
      "http://rentmate.example/downloads/rentmate.apk",
      "https://other.example/downloads/rentmate.apk",
      `${gh}?x=1`,
    ])
      expect(isOfficialApkUrl(bad, site), bad).toBe(false);
  });

  it("shows install guidance and the hash next to a verified APK", () => {
    const d = androidDownload(verified("/downloads/rentmate-1.0.0.apk"), "https://rentmate.example");
    const html = renderToStaticMarkup(createElement(AndroidDownload, { download: d }));
    expect(html).toContain('href="/downloads/rentmate-1.0.0.apk"');
    expect(html).toContain("v1.0.0");
    expect(html).toContain(SHA);
    expect(html).toMatch(/unknown sources/);
  });

  it("prefers the Play listing over a direct APK", () => {
    const d = androidDownload({
      ...verified("/downloads/rentmate-1.0.0.apk"),
      VITE_ANDROID_PLAY_URL: PLAY_STORE_URL,
    });
    expect(d.kind).toBe("play");
  });
});
