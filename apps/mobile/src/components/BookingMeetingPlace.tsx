import { useCallback, useEffect, useState } from "react";
import { Linking, Text, TextInput, View } from "react-native";
import { authedApiRequest, supabaseSessionAuth } from "../lib/authedApi";
import { bookingErrorMessage, type Booking } from "../lib/bookings";
import {
  BOOKING_RPC,
  CONTACT_BLOCKED_MESSAGE,
  findContactInfo,
  meetingDirectionsUrl,
  meetingPlaceView,
  placeAnswerOptions,
} from "../lib/shared";
import { apiBaseUrl, supabase } from "../lib/supabase";
import { Body, Button, Notice, usePalette } from "../ui";
import { Card } from "./Card";

type Proposal = { id: string; proposed_by: string; name: string; address: string | null };

const OPEN = new Set(["requested", "pending", "accepted"]);

/**
 * The meeting place, identical to the website's booking card: the same columns, the same pending suggestion and the
 * same server function to answer it (booking_answer_place). A new place can be suggested as a typed public place
 * through the RentMate API, which applies the same home-address and contact checks as the website.
 */
export function BookingMeetingPlace({
  booking: b,
  me,
  onChanged,
}: {
  booking: Booking;
  me: string;
  onChanged: () => void;
}) {
  const c = usePalette();
  const [pending, setPending] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const view = meetingPlaceView(b);
  const changeable = OPEN.has(b.status) && Date.parse(b.starts_at) > Date.now();

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase
      .from("booking_place_proposals")
      .select("id, proposed_by, name, address")
      .eq("booking_id", b.id)
      .eq("status", "pending")
      .maybeSingle();
    setPending((data as Proposal | null) ?? null);
  }, [b.id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function answer(action: "accept" | "reject" | "withdraw") {
    if (!supabase || !pending) return;
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.rpc(BOOKING_RPC.answerPlace, {
      p_proposal: pending.id,
      p_action: action,
    });
    setBusy(false);
    if (e) return setError(bookingErrorMessage(e));
    await load();
    onChanged();
  }

  async function suggest() {
    const n = name.trim();
    const a = address.trim();
    if (n.length < 2 || a.length < 2) return setError("Enter the place name and its area.");
    if (findContactInfo(`${n} ${a}`)) return setError(CONTACT_BLOCKED_MESSAGE);
    if (!supabase || !apiBaseUrl) return;
    setBusy(true);
    setError(null);
    try {
      await authedApiRequest(supabaseSessionAuth(supabase.auth), {
        base: apiBaseUrl,
        method: "POST",
        path: `/api/v1/bookings/${encodeURIComponent(b.id)}/place`,
        body: { kind: "custom", name: n, address: a },
      });
      setSuggesting(false);
      setName("");
      setAddress("");
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The place could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  const input = {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    padding: 12,
    color: c.text,
    backgroundColor: c.bg,
  };
  return (
    <Card>
      <Text style={{ color: c.text, fontWeight: "700" }}>
        {view.confirmed ? "Confirmed meeting place" : "Proposed meeting place"}
      </Text>
      <Text style={{ color: c.text }}>{view.name}</Text>
      {view.address ? <Text style={{ color: c.muted }}>{view.address}</Text> : null}
      <Button
        label="Directions in Google Maps"
        kind="plain"
        onPress={() => void Linking.openURL(meetingDirectionsUrl(b))}
      />
      {pending ? (
        <View style={{ gap: 8 }}>
          <Notice kind="info">
            {pending.proposed_by === me ? "You suggested" : "New place suggested:"} {pending.name}
            {pending.address ? `, ${pending.address}` : ""}. The meeting place changes only if accepted.
          </Notice>
          {placeAnswerOptions(pending.proposed_by, me).map((o) => (
            <Button
              key={o}
              label={
                o === "accept"
                  ? "Accept new place"
                  : o === "reject"
                    ? "Keep current place"
                    : "Withdraw suggestion"
              }
              kind={o === "accept" ? "primary" : "plain"}
              busy={busy}
              onPress={() => void answer(o)}
            />
          ))}
        </View>
      ) : changeable ? (
        suggesting ? (
          <View style={{ gap: 8 }}>
            <TextInput
              accessibilityLabel="Place name"
              placeholder="Place name, e.g. Lodhi Garden, Gate 1"
              placeholderTextColor={c.muted}
              value={name}
              onChangeText={setName}
              maxLength={160}
              style={input}
            />
            <TextInput
              accessibilityLabel="Area and city"
              placeholder="Area and city"
              placeholderTextColor={c.muted}
              value={address}
              onChangeText={setAddress}
              maxLength={300}
              style={input}
            />
            <Body muted>
              Public places only: a cafe, restaurant, mall or park. Never a home or hotel room.
            </Body>
            <Button label="Send suggestion" busy={busy} onPress={() => void suggest()} />
            <Button label="Cancel" kind="plain" onPress={() => setSuggesting(false)} />
          </View>
        ) : (
          <Button label="Suggest a different place" kind="plain" onPress={() => setSuggesting(true)} />
        )
      ) : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
    </Card>
  );
}
