import { useEffect, useState } from "react";
import { apiBaseUrl, supabase } from "../../src/lib/supabase";
import {
  AccountDeletionError,
  DELETE_CONFIRM_WORD,
  DELETION_RETRY_MESSAGE,
  deleteAccountViaServer,
  isDeleteConfirmed,
} from "../../src/lib/shared";
import { Body, Button, Field, Notice, Screen, Title } from "../../src/ui";
import { useSession } from "../../src/session";
import {
  disablePushNotifications,
  enablePushNotifications,
  isPushNotificationsEnabled,
  unregisterBeforeSignOut,
} from "../../src/lib/pushRegistration";

/**
 * Sign out and permanent account deletion. Deletion goes only through the RentMate API (DELETE /api/v1/account),
 * which removes photos and then the account; the app never deletes anything itself. On any failure nothing is
 * deleted and the member can try again (same flow as the web, shared code).
 */
export default function Settings() {
  const { session } = useSession();
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!session) {
      setPushEnabled(false);
      return () => {
        active = false;
      };
    }
    void isPushNotificationsEnabled(session).then((enabled) => {
      if (active) setPushEnabled(enabled);
    });
    return () => {
      active = false;
    };
  }, [session?.user.id]);

  async function togglePushNotifications() {
    if (!session || pushBusy) return;
    setPushBusy(true);
    setPushError(null);
    try {
      if (pushEnabled) {
        await disablePushNotifications(session);
        setPushEnabled(false);
      } else {
        const enabled = await enablePushNotifications(session);
        setPushEnabled(enabled);
        if (!enabled) {
          setPushError(
            "Notifications were not enabled. Please allow notifications in your Android device settings and try again.",
          );
        }
      }
    } catch {
      setPushError("Could not save your notification preference. Please try again.");
    } finally {
      setPushBusy(false);
    }
  }

  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut() {
    // Remove this device's push registration while the session can still authenticate it (bounded to a few
    // seconds); sign-out always proceeds, and a failed cleanup is retried at the next sign-in.
    if (session) await unregisterBeforeSignOut(session).catch(() => false);
    await supabase?.auth.signOut().catch(() => undefined);
  }

  async function deleteAccount() {
    if (!supabase || !isDeleteConfirmed(typed)) return;
    setBusy(true);
    setError(null);
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) {
      setBusy(false);
      return setError("Please sign in again, then delete your account.");
    }
    try {
      await deleteAccountViaServer(token, apiBaseUrl);
    } catch (e) {
      setBusy(false);
      return setError(e instanceof AccountDeletionError ? e.message : DELETION_RETRY_MESSAGE);
    }
    await supabase.auth.signOut().catch(() => undefined);
  }

  return (
    <Screen>
      <Title>Settings</Title>
      <Button label="Sign out" kind="plain" onPress={() => void signOut()} />
      <Title>Push notifications</Title>
      <Body>
        Choose whether RentMate can send notifications to this Android device. Android notification permission
        remains under your control.
      </Body>
      <Button
        label={pushEnabled ? "Turn off notifications" : "Enable notifications"}
        kind={pushEnabled ? "plain" : "primary"}
        onPress={() => void togglePushNotifications()}
        busy={pushBusy}
        disabled={!session}
      />
      {pushError ? <Notice kind="error">{pushError}</Notice> : null}

      <Title>Delete your account</Title>
      <Body>
        This permanently deletes your sign-in, profile, photos, likes, matches and messages. Safety reports
        are kept without your name. It can’t be undone.
      </Body>
      <Field
        label={`Type ${DELETE_CONFIRM_WORD} to confirm`}
        value={typed}
        onChangeText={setTyped}
        autoCapitalize="characters"
        autoCorrect={false}
      />
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Button
        label="Permanently delete my account"
        kind="danger"
        onPress={() => void deleteAccount()}
        busy={busy}
        disabled={!isDeleteConfirmed(typed)}
      />
    </Screen>
  );
}
