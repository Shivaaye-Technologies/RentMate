// Independent build evidence from EAS (Expo Application Services) for a public Android release.
//
// The approval in release/android-release-trust.json names an EAS build ID, the source commit, the artifact SHA-256,
// the version and the signing certificate. This module asks EAS itself (https://api.expo.dev/graphql, authenticated with
// an EXPO_TOKEN that is never stored in the repository) what that build is. It then checks that the build is FINISHED,
// for Android, belongs to RentMate's EAS project, used an approved build profile, built the approved commit and
// version, and that EAS's own artifact has the approved SHA-256 and signing certificate. A free-text claim from the
// operator is never accepted as evidence. Anything missing, unexpected or unauthenticated fails closed.
//
// The GraphQL fields below follow the public EAS schema (also used in .github/workflows/android-eas-signed-apk.yml:
// buildProfile, status, appVersion, appBuildVersion, gitCommitHash, artifacts.buildUrl). Before the first public
// release, run this once against the real API (docs/RELEASE_PROTECTION.md) and confirm the fields match.
import { createHash } from "node:crypto";
import { inspectApk } from "./apk.mjs";

export const EAS_GRAPHQL_URL = "https://api.expo.dev/graphql";
export const EAS_BUILD_QUERY = `query RentMateReleaseBuild($id: ID!) {
  builds { byId(buildId: $id) {
    id status platform buildProfile distribution appVersion appBuildVersion gitCommitHash
    artifacts { buildUrl applicationArchiveUrl }
    project { __typename ... on App { id slug ownerAccount { name } } }
  } }
}`;
const MAX_ARTIFACT = 300 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

export class EasError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * A client for the EAS GraphQL API. Without a token it refuses to run (fails closed): evidence that was not fetched
 * from EAS with credentials is not evidence.
 */
export function easClient({ token, fetchFn = globalThis.fetch, url = EAS_GRAPHQL_URL } = {}) {
  return {
    async getBuild(id) {
      if (!token)
        throw new EasError("no_token", "EXPO_TOKEN is not set: the EAS build record cannot be fetched");
      if (typeof fetchFn !== "function") throw new EasError("no_network", "no network access to EAS");
      const u = new URL(url);
      if (u.protocol !== "https:" || u.hostname !== "api.expo.dev")
        throw new EasError("bad_endpoint", "EAS evidence is only accepted from https://api.expo.dev");
      const res = await fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ query: EAS_BUILD_QUERY, variables: { id } }),
      });
      if (res.status === 401 || res.status === 403)
        throw new EasError("unauthenticated", `EAS refused the token (HTTP ${res.status})`);
      if (!res.ok) throw new EasError("http", `EAS answered HTTP ${res.status}`);
      const json = await res.json();
      if (json?.errors?.length)
        throw new EasError("graphql", `EAS: ${json.errors.map((e) => e.message).join("; ")}`);
      const build = json?.data?.builds?.byId;
      if (!build || typeof build !== "object") throw new EasError("not_found", `EAS has no build ${id}`);
      return build;
    },
    /** EAS's own copy of the build artifact. Only expo.dev hosts are accepted. */
    async downloadArtifact(artifactUrl) {
      if (!officialArtifactHost(artifactUrl))
        throw new EasError("bad_artifact_host", `the EAS artifact URL is not on expo.dev: ${artifactUrl}`);
      const res = await fetchFn(artifactUrl, { redirect: "follow" });
      if (!res.ok)
        throw new EasError("http", `the EAS artifact could not be downloaded (HTTP ${res.status})`);
      const len = Number(res.headers?.get?.("content-length") ?? 0);
      if (len > MAX_ARTIFACT) throw new EasError("too_large", "the EAS artifact is too large");
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length > MAX_ARTIFACT) throw new EasError("too_large", "the EAS artifact is too large");
      return body;
    },
  };
}

function officialArtifactHost(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "expo.dev" || u.hostname.endsWith(".expo.dev"));
  } catch {
    return false;
  }
}

/**
 * Compares the approval with the EAS build record and EAS's own artifact. Returns { problems: string[], evidence }.
 * An empty problems list is the only success.
 */
export async function easBuildEvidence({ approval, trust, versionName, versionCode, client }) {
  const problems = [];
  const eas = trust?.eas ?? {};
  const allowed = Array.isArray(eas.allowedProfiles) ? eas.allowedProfiles : [];
  const never = Array.isArray(eas.neverTrustProfiles) ? eas.neverTrustProfiles : [];
  if (!UUID.test(String(eas.projectId ?? "")) || !eas.accountName || !eas.projectSlug)
    return {
      problems: [
        "the trust file does not name RentMate's EAS project (eas.projectId, accountName, projectSlug)",
      ],
    };
  if (allowed.length === 0)
    return {
      problems: ["no EAS build profile is approved for public release (eas.allowedProfiles is empty)"],
    };
  if (!approval) return { problems: ["no approved release to check against EAS"] };
  if (!client) return { problems: ["no EAS client: the build record cannot be fetched"] };

  let build;
  try {
    build = await client.getBuild(approval.easBuildId);
  } catch (e) {
    return { problems: [`EAS evidence unavailable (${e?.code ?? "error"}): ${e?.message ?? e}`] };
  }
  const eq = (label, actual, expected) => {
    if (actual !== expected)
      problems.push(
        `${label}: EAS says ${JSON.stringify(actual)}, approval says ${JSON.stringify(expected)}`,
      );
  };
  eq("build id", build.id, approval.easBuildId);
  eq("status", build.status, "FINISHED");
  eq("platform", build.platform, "ANDROID");
  eq("project", build.project?.id, eas.projectId);
  eq("project slug", build.project?.slug, eas.projectSlug);
  eq("project owner", build.project?.ownerAccount?.name, eas.accountName);
  eq("version", build.appVersion, versionName);
  eq("versionCode", String(build.appBuildVersion ?? ""), String(versionCode));
  eq("source commit", String(build.gitCommitHash ?? "").toLowerCase(), approval.gitCommit);
  if (!allowed.includes(build.buildProfile) || never.includes(build.buildProfile))
    problems.push(`build profile ${JSON.stringify(build.buildProfile)} is not approved for public release`);

  const artifactUrl = build.artifacts?.applicationArchiveUrl ?? build.artifacts?.buildUrl ?? null;
  let artifactSha256 = null;
  if (!artifactUrl) problems.push("EAS has no artifact for this build");
  else if (!officialArtifactHost(artifactUrl))
    problems.push(`the EAS artifact URL is not on expo.dev: ${artifactUrl}`);
  else {
    let body = null;
    try {
      body = await client.downloadArtifact(artifactUrl);
    } catch (e) {
      problems.push(`the EAS artifact could not be downloaded (${e?.code ?? "error"}): ${e?.message ?? e}`);
    }
    if (body) {
      artifactSha256 = sha256(body);
      if (artifactSha256 !== approval.apkSha256)
        problems.push(`EAS's artifact SHA-256 ${artifactSha256} is not the approved hash`);
      try {
        const info = inspectApk(body);
        if (info.signature.certSha256 !== approval.signingCertSha256)
          problems.push("EAS's artifact is signed by a different certificate than approved");
        if (info.manifest.versionName !== versionName || info.manifest.versionCode !== versionCode)
          problems.push("EAS's artifact has a different version than approved");
      } catch (e) {
        problems.push(`EAS's artifact is not a valid signed APK: ${e?.code ?? e?.message ?? e}`);
      }
    }
  }
  return {
    problems,
    evidence: {
      easBuildId: build.id,
      buildProfile: build.buildProfile,
      gitCommitHash: build.gitCommitHash,
      artifactSha256,
    },
  };
}
