import { useCallback, useEffect, useState } from "react";
import { Redirect, Stack, useRouter, useSegments } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { useSession } from "../../src/session";
import { profileDb } from "../../src/lib/data";
import { declarationStatus } from "../../src/lib/shared";
import {
  declarationCheckKey,
  gateAfterCheck,
  gateWhileChecking,
  type GateState,
} from "../../src/lib/appGate";
import { Body, Button, Notice, Screen, Title, usePalette } from "../../src/ui";

export default function AppLayout() {
  const c = usePalette();
  const { ready, session } = useSession();
  const segments = useSegments();
  const router = useRouter();
  const isDeclarationRoute = segments[segments.length - 1] === "declare-age";
  const [gate, setGate] = useState<GateState>("checking");
  // Keyed to the user, not the session object: a TOKEN_REFRESHED must never re-run this or unmount the tabs
  // (see src/lib/appGate.ts for the 2-second tab-switching regression).
  const checkKey = declarationCheckKey(ready, session);

  const checkDeclaration = useCallback(async () => {
    if (!profileDb || !checkKey) return;
    setGate(gateWhileChecking);
    const result = await declarationStatus(profileDb);
    setGate((current) => gateAfterCheck(current, result));
  }, [checkKey]);

  useEffect(() => {
    if (checkKey) void checkDeclaration();
  }, [checkDeclaration, checkKey, isDeclarationRoute]);

  if (!ready) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: c.bg }}>
        <ActivityIndicator accessibilityLabel="Loading RentMate" color={c.accent} size="large" />
      </View>
    );
  }
  if (!session) return <Redirect href="/sign-in" />;
  if (gate === "checking") {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: c.bg }}>
        <ActivityIndicator accessibilityLabel="Checking your age declaration" color={c.accent} size="large" />
      </View>
    );
  }
  if (gate === "missing" && !isDeclarationRoute) return <Redirect href="/declare-age" />;
  if (typeof gate === "object" && !isDeclarationRoute) {
    return (
      <Screen>
        <Title>We couldn't verify your declaration</Title>
        <Notice kind="error">{gate.error}</Notice>
        <Body>Access stays locked until RentMate can confirm your 18+ declaration.</Body>
        <Button label="Try again" onPress={() => void checkDeclaration()} />
        <Button
          label="Continue to date-of-birth declaration"
          kind="plain"
          onPress={() => router.replace("/declare-age")}
        />
      </Screen>
    );
  }
  if (gate !== "declared") {
    return (
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="declare-age" />
      </Stack>
    );
  }

  // Every screen outside the five tabs is a stack screen, so the Android back button and the on-screen back arrow
  // always return to the screen you came from (tabs alone send "back" to the first tab).
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: c.bg },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="booking" />
      <Stack.Screen name="user/[id]" options={{ animation: "slide_from_bottom" }} />
    </Stack>
  );
}
