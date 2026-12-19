import { BOOKING_LIST_LIMIT, BOOKING_RPC, BOOKING_SELECT } from "../../../src/lib/shared";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Text } from "react-native";
import { Card } from "../../../src/components/Card";
import {
  bookingErrorMessage,
  formatWhen,
  roleIn,
  STATUS_LABEL,
  type Booking,
} from "../../../src/lib/bookings";
import { supabase } from "../../../src/lib/supabase";
import { Body, Button, Notice, Screen, usePalette } from "../../../src/ui";
import { dbFailure } from "../../../src/lib/diagnostics";

export default function MyBookings() {
  const c = usePalette();
  const router = useRouter();
  const [rows, setRows] = useState<Booking[] | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!supabase) return setError("App configuration is missing.");
    setError(null);
    // Any failure (offline, timeout, permission) ends the spinner with a message; it never spins forever.
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return setError("Please sign in again.");
      setMe(auth.user.id);
      // Unanswered requests whose time has passed expire on the server and return their tokens.
      await supabase.rpc(BOOKING_RPC.expireStale);
      const { data, error: e } = await supabase
        .from("bookings")
        .select(BOOKING_SELECT)
        .order("starts_at", { ascending: false })
        .limit(BOOKING_LIST_LIMIT);
      if (e) {
        dbFailure("bookings", e);
        return setError(bookingErrorMessage(e));
      }
      setRows((data ?? []) as unknown as Booking[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your bookings.");
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <Screen>
      {error ? (
        <>
          <Notice kind="error">{error}</Notice>
          <Button label="Try again" onPress={() => void load()} />
        </>
      ) : null}
      {!rows && !error ? <ActivityIndicator accessibilityLabel="Loading bookings" color={c.accent} /> : null}
      {rows && rows.length === 0 ? (
        <>
          <Body muted>You have no bookings yet.</Body>
          <Button label="Find a companion" onPress={() => router.push("/companions")} />
        </>
      ) : null}
      {rows?.map((b) => (
        <Card
          key={b.id}
          label={`Open booking ${b.reference}`}
          onPress={() => router.push({ pathname: "/booking/[id]", params: { id: b.id } })}
        >
          <Text style={{ color: c.text, fontWeight: "700" }}>{b.service_title}</Text>
          <Text style={{ color: c.muted }}>
            {formatWhen(b.starts_at)} ·{" "}
            {me && roleIn(b, me) === "companion" ? "You are the companion" : "You booked"}
          </Text>
          <Text style={{ color: c.accent, fontWeight: "600" }}>{STATUS_LABEL[b.status] ?? b.status}</Text>
        </Card>
      ))}
    </Screen>
  );
}
