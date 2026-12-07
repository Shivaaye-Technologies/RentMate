import * as Linking from "expo-linking";
import { Link, Redirect, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { AUTH_CALLBACK_PATH, callbackForRoute, callbackParams, completeOAuthLink } from "../../src/lib/auth";
import { authClient } from "../../src/lib/authClient";
import { Body, Button, Notice, Screen, Title } from "../../src/ui";

/**
 * rentmate://auth/callback: finishes an email confirmation or Google sign-in (one-time PKCE code), on a cold start or
 * while the app is running. When the in-app Google browser session already exchanged this code, the shared one-time
 * exchange returns that result instead of exchanging the code again.
 */
export default function AuthCallback() {
  const params = useLocalSearchParams<Record<string, string>>();
  const linkingUrl = Linking.useLinkingURL();
  const link = callbackForRoute(params, linkingUrl, AUTH_CALLBACK_PATH);
  const key = `${link.code ?? ""}|${link.errorCode ?? ""}|${link.error ?? ""}`;
  const [state, setState] = useState<"working" | "done" | { error: string }>("working");

  useEffect(() => {
    if (!authClient) return;
    let active = true;
    setState("working");
    void completeOAuthLink(authClient, callbackParams(link)).then((r) => {
      if (active) setState(r.ok ? "done" : { error: r.message ?? "Please sign in again." });
    });
    return () => {
      active = false;
    };
    // Runs once per distinct link (code or error), not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (state === "done") return <Redirect href="/home" />;
  return (
    <Screen>
      <Title>Signing you in</Title>
      {state === "working" ? (
        <Body muted>Completing secure sign-in…</Body>
      ) : (
        <>
          <Notice kind="error">{state.error}</Notice>
          <Link href="/sign-in" asChild>
            <Button label="Back to sign in" kind="plain" onPress={() => undefined} />
          </Link>
        </>
      )}
    </Screen>
  );
}
