import { Link } from "expo-router";
import { useState } from "react";
import { continueWithGoogle as runGoogle, signIn, type FieldErrors } from "../../src/lib/auth";
import { authClient, callbackUrl, googleOptions, openAuthSession } from "../../src/lib/authClient";
import { AuthHero } from "../../src/components/AuthHero";
import { Button, Field, Notice, Screen } from "../../src/ui";

export default function SignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"email" | "google" | null>(null);
  const [fields, setFields] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!authClient || busy) return;
    setBusy("email");
    setError(null);
    const r = await signIn(authClient, email, password);
    setBusy(null);
    // On success the session listener moves the member into the app.
    if (!r.ok) {
      setFields(r.fields ?? {});
      setError(r.message ?? null);
    }
  }

  async function continueWithGoogle() {
    if (!authClient || busy) return;
    setBusy("google");
    setError(null);
    // Signs in an existing member or creates the account on first use; the session listener then moves them on.
    const r = await runGoogle(authClient, openAuthSession, callbackUrl(), googleOptions);
    setBusy(null);
    if (!r.ok) setError(r.message ?? "Unable to finish Google sign-in.");
  }

  return (
    <Screen>
      <AuthHero line="Cross paths with people who share your vibe." />
      <Button
        label="G  Continue with Google"
        kind="plain"
        onPress={() => void continueWithGoogle()}
        busy={busy === "google"}
        disabled={busy !== null}
      />
      <Field
        label="Email"
        value={email}
        onChangeText={setEmail}
        error={fields.email}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
      />
      <Field
        label="Password"
        value={password}
        onChangeText={setPassword}
        error={fields.password}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        onSubmitEditing={() => void submit()}
      />
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Button
        label="Sign in"
        onPress={() => void submit()}
        busy={busy === "email"}
        disabled={busy !== null}
      />
      <Link href="/forgot-password" asChild>
        <Button label="Forgot your password?" kind="plain" onPress={() => undefined} />
      </Link>
      <Link href="/sign-up" asChild>
        <Button label="New here? Create an account" kind="plain" onPress={() => undefined} />
      </Link>
    </Screen>
  );
}
