import * as Linking from "expo-linking";
import { Link, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import {
  AUTH_RESET_PATH,
  callbackForRoute,
  callbackParams,
  completeEmailLink,
  endRecoverySession,
  setNewPassword,
} from "../../src/lib/auth";
import { authClient } from "../../src/lib/authClient";
import { Body, Button, Field, Notice, Screen, Title } from "../../src/ui";

/**
 * rentmate://auth/reset?code=… from a password-reset email: opens a recovery session (PKCE code exchange, once), then
 * sets a new password. Success is shown only after Supabase confirms the update; the recovery session on this phone
 * then ends and the member signs in with the new password.
 */
export default function ResetPassword() {
  const params = useLocalSearchParams<Record<string, string>>();
  const linkingUrl = Linking.useLinkingURL();
  const link = callbackForRoute(params, linkingUrl, AUTH_RESET_PATH);
  const key = `${link.code ?? ""}|${link.errorCode ?? ""}|${link.error ?? ""}`;
  const [phase, setPhase] = useState<"opening" | "form" | "done" | "done-signed-in" | { error: string }>(
    "opening",
  );
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!authClient) return;
    let active = true;
    setPhase("opening");
    void completeEmailLink(authClient, callbackParams(link)).then((r) => {
      if (active) setPhase(r.ok ? "form" : { error: r.message ?? "Please request a new link." });
    });
    return () => {
      active = false;
    };
    // Runs once per distinct link (code or error).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  async function submit() {
    if (!authClient || busy) return;
    setBusy(true);
    setError(null);
    setFieldError(null);
    const r = await setNewPassword(authClient, password, repeat);
    setBusy(false);
    if (r.ok) {
      // Supabase confirmed the new password. If this phone could not be signed out, the member stays signed in
      // instead of being sent to a sign-in screen that would bounce them straight back into the app.
      return setPhase((await endRecoverySession(authClient)) ? "done" : "done-signed-in");
    }
    setFieldError(r.fields?.password ?? null);
    setError(r.message ?? null);
  }

  if (phase === "done") {
    return (
      <Screen>
        <Title>Password changed</Title>
        <Body>Your new password is saved. Sign in with it to continue.</Body>
        <Link href="/sign-in" replace asChild>
          <Button label="Sign in" onPress={() => undefined} />
        </Link>
      </Screen>
    );
  }
  if (phase === "done-signed-in") {
    return (
      <Screen>
        <Title>Password changed</Title>
        <Body>
          Your new password is saved, and you are still signed in on this phone. Use it next time you sign in.
        </Body>
        <Link href="/home" replace asChild>
          <Button label="Continue" onPress={() => undefined} />
        </Link>
      </Screen>
    );
  }
  if (phase === "opening") {
    return (
      <Screen>
        <Title>Reset your password</Title>
        <Body muted>One moment…</Body>
      </Screen>
    );
  }
  if (typeof phase === "object") {
    return (
      <Screen>
        <Title>Reset your password</Title>
        <Notice kind="error">{phase.error}</Notice>
        <Link href="/forgot-password" asChild>
          <Button label="Request a new link" kind="plain" onPress={() => undefined} />
        </Link>
      </Screen>
    );
  }
  return (
    <Screen>
      <Title>Choose a new password</Title>
      <Field
        label="New password (8+ characters, letters and numbers)"
        value={password}
        onChangeText={setPassword}
        error={fieldError}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <Field
        label="Repeat the new password"
        value={repeat}
        onChangeText={setRepeat}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Button label="Save new password" onPress={() => void submit()} busy={busy} />
    </Screen>
  );
}
