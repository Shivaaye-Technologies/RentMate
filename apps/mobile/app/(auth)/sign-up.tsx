import { AuthHero } from "../../src/components/AuthHero";
import { Link } from "expo-router";
import { useState } from "react";
import { continueWithGoogleSignUp, signUp, type FieldErrors } from "../../src/lib/auth";
import { authClient, callbackUrl, googleOptions, openAuthSession } from "../../src/lib/authClient";
import { Body, Button, Checkbox, Field, Notice, Screen, Title } from "../../src/ui";

export default function SignUp() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [adult, setAdult] = useState(false);
  const [fields, setFields] = useState<FieldErrors>({});
  const [busy, setBusy] = useState<"email" | "google" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit() {
    if (!authClient || busy) return;
    setBusy("email");
    setError(null);
    const r = await signUp(authClient, { email, password, adultConfirmed: adult }, callbackUrl());
    setBusy(null);
    if (!r.ok) {
      setFields(r.fields ?? {});
      setError(r.message ?? null);
    } else if (r.needsConfirmation) setSent(true);
  }

  /** Google creates the account on first use (or signs in an existing member); the 18+ box must be ticked first. */
  async function continueWithGoogle() {
    if (!authClient || busy) return;
    setBusy("google");
    setError(null);
    const r = await continueWithGoogleSignUp(
      authClient,
      openAuthSession,
      callbackUrl(),
      adult,
      googleOptions,
    );
    setBusy(null);
    if (!r.ok) {
      setFields("fields" in r && r.fields ? r.fields : {});
      setError(r.message ?? "Unable to finish Google sign-up.");
    }
  }

  if (sent) {
    return (
      <Screen>
        <Title>Confirm your email</Title>
        <Body>
          Your sign-up was received. Your account is not active until you confirm your email: open the link we
          sent to {email.trim()} on this phone, in the RentMate app, then sign in.
        </Body>
        <Body muted>
          No email after a few minutes? Check spam, and use only the newest email. You can sign in after
          confirming.
        </Body>
        <Link href="/sign-in" replace asChild>
          <Button label="Go to sign in" kind="plain" onPress={() => undefined} />
        </Link>
      </Screen>
    );
  }

  return (
    <Screen>
      <AuthHero line="Create your account" />
      <Checkbox
        label="I confirm that I am 18 or older."
        checked={adult}
        onChange={setAdult}
        error={fields.adult}
      />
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
        label="Password (8+ characters, letters and numbers)"
        value={password}
        onChangeText={setPassword}
        error={fields.password}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Button
        label="Create account"
        onPress={() => void submit()}
        busy={busy === "email"}
        disabled={busy !== null}
      />
    </Screen>
  );
}
