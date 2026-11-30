import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Text } from "react-native";
import { Card, Chips } from "../../../../src/components/Card";
import {
  bookingErrorMessage,
  bookingSubmissionKind,
  durationOptions,
  newRequestKey,
  startOptions,
} from "../../../../src/lib/bookings";
import { formatIndianNumber } from "../../../../src/lib/shared";
import { supabase } from "../../../../src/lib/supabase";
import { Body, Button, Field, Notice, Screen, Title, usePalette } from "../../../../src/ui";

type Service = {
  id: string;
  title: string;
  description: string;
  pricing: "hourly" | "session";
  price_tokens: number | null;
  min_minutes: number;
  max_minutes: number;
};
type Quote = {
  gross_tokens: number;
  available_balance: number;
  enough_tokens: boolean;
  token_booking_available: boolean;
};
type QuoteState = "idle" | "loading" | "ready" | "error";

export default function NewBooking() {
  const c = usePalette();
  const router = useRouter();
  const { companion } = useLocalSearchParams<{ companion: string }>();
  const [headline, setHeadline] = useState<string | null>(null);
  const [services, setServices] = useState<Service[] | null>(null);
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [start, setStart] = useState<string | null>(null);
  const [place, setPlace] = useState("");
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteState, setQuoteState] = useState<QuoteState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A booking attempt keeps its key across retries; changing service, duration or time creates a new attempt.
  const key = useRef<string>(newRequestKey());
  const service = services?.find((s) => s.id === serviceId) ?? null;
  const starts = useMemo(() => startOptions(new Date()), []);

  useEffect(() => {
    if (!supabase || !companion) return;
    let live = true;
    void (async () => {
      const [p, s] = await Promise.all([
        supabase!
          .from("companion_profiles")
          .select("headline")
          .eq("user_id", companion)
          .maybeSingle(),
        supabase!
          .from("companion_services")
          .select("id, title, description, pricing, price_tokens, min_minutes, max_minutes")
          .eq("companion_id", companion)
          .eq("active", true),
      ]);
      if (!live) return;
      if (p.error || s.error) return setError(bookingErrorMessage(p.error ?? s.error));
      if (!p.data) return setError("This companion is not available.");
      setHeadline(p.data.headline as string);
      setServices((s.data ?? []) as Service[]);
    })();
    return () => {
      live = false;
    };
  }, [companion]);

  useEffect(() => {
    key.current = newRequestKey();
  }, [serviceId, minutes, start]);

  useEffect(() => {
    let live = true;
    setQuote(null);
    setError(null);
    if (!service || service.price_tokens == null || !minutes) {
      setQuoteState("idle");
      return () => {
        live = false;
      };
    }
    if (!supabase) {
      setQuoteState("error");
      setError("Booking is unavailable because the secure service is not configured.");
      return () => {
        live = false;
      };
    }
    setQuoteState("loading");
    void Promise.resolve(
      supabase
        .rpc("booking_token_quote", { p_service: service.id, p_minutes: minutes })
        .single(),
    )
      .then(({ data, error: quoteError }) => {
        if (!live) return;
        if (quoteError || !data) {
          setQuoteState("error");
          setError(bookingErrorMessage(quoteError ?? new Error("The token quote was empty.")));
          return;
        }
        setQuote(data as Quote);
        setQuoteState("ready");
      })
      .catch((quoteError: unknown) => {
        if (!live) return;
        setQuoteState("error");
        setError(bookingErrorMessage(quoteError));
      });
    return () => {
      live = false;
    };
  }, [service?.id, service?.price_tokens, minutes]);

  async function request() {
    if (!supabase || !service || !minutes || !start || busy) return;
    if (place.trim().length < 3) return setError("Name the public place where you will meet.");
    const submissionKind = bookingSubmissionKind(service.price_tokens, quoteState, quote);
    const priced = service.price_tokens != null;
    // Priced services must have a fresh, successful, permitted quote. Never downgrade to legacy booking.
    if (priced && submissionKind !== "token" && quoteState !== "ready") {
      return setError(
        quoteState === "error"
          ? "The token quote failed. Retry the quote before booking; no booking was submitted."
          : "Your token quote is still loading. Please wait before booking.",
      );
    }
    if (priced && submissionKind !== "token") {
      return setError(
        !quote?.token_booking_available
          ? "Token booking is not enabled for this account. No booking was submitted."
          : "You do not have enough available tokens. No booking was submitted.",
      );
    }

    setBusy(true);
    setError(null);
    try {
      const args = {
        p_service: service.id,
        p_starts_at: start,
        p_minutes: minutes,
        p_meeting_point: place.trim(),
        p_note: note.trim(),
        p_idempotency_key: key.current,
      };
      const { data, error: submitError } = priced
        ? await supabase.rpc("booking_request_with_tokens", args)
        : await supabase.rpc("booking_request", args);
      if (submitError) {
        setError(bookingErrorMessage(submitError));
        return;
      }
      if (!data) {
        setError(
          "The server did not confirm this booking. Check your bookings before retrying.",
        );
        return;
      }
      router.replace({ pathname: "/booking/[id]", params: { id: String(data) } });
    } catch (submitError) {
      setError(bookingErrorMessage(submitError));
    } finally {
      setBusy(false);
    }
  }

  if (error && !services) {
    return (
      <Screen>
        <Notice kind="error">{error}</Notice>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!services) {
    return (
      <Screen>
        <ActivityIndicator accessibilityLabel="Loading services" color={c.accent} />
      </Screen>
    );
  }

  const priced = service?.price_tokens != null;
  const submissionKind = service
    ? bookingSubmissionKind(service.price_tokens, quoteState, quote)
    : "blocked";
  const canSubmit = !!service && !!minutes && !!start && submissionKind !== "blocked";

  return (
    <Screen>
      <Title>{headline}</Title>
      <Body muted>
        Choose an activity. Prices and token quotes are confirmed by RentMate's server.
      </Body>
      {services.length === 0 ? (
        <Body muted>This companion has no active services.</Body>
      ) : null}
      {services.map((s) => (
        <Card
          key={s.id}
          label={`Choose ${s.title}`}
          onPress={() => (setServiceId(s.id), setMinutes(s.min_minutes))}
        >
          <Text style={{ color: s.id === serviceId ? c.accent : c.text, fontWeight: "700" }}>
            {s.id === serviceId ? "● " : ""}
            {s.title}
          </Text>
          {s.description ? <Text style={{ color: c.muted }}>{s.description}</Text> : null}
          <Text style={{ color: c.text }}>
            {s.price_tokens == null
              ? "Request only — no token price"
              : `${formatIndianNumber(s.price_tokens)} tokens ${
                  s.pricing === "hourly" ? "per hour" : "per session"
                }`}
          </Text>
        </Card>
      ))}
      {service ? (
        <>
          <Text style={{ color: c.text, fontWeight: "700" }}>How long</Text>
          <Chips
            options={durationOptions(service.min_minutes, service.max_minutes).map((m) => ({
              value: m,
              label: `${m} min`,
            }))}
            value={minutes}
            onChange={setMinutes}
          />
          <Text style={{ color: c.text, fontWeight: "700" }}>When</Text>
          <Chips
            options={starts.map((d) => ({
              value: d.toISOString(),
              label: d.toLocaleString("en-IN", {
                weekday: "short",
                day: "numeric",
                hour: "numeric",
              }),
            }))}
            value={start}
            onChange={setStart}
          />
          <Field
            label="Public meeting place (café, museum, park entrance…)"
            value={place}
            onChangeText={setPlace}
            maxLength={120}
          />
          <Field
            label="Note (optional)"
            value={note}
            onChangeText={setNote}
            maxLength={500}
            multiline
          />
          {priced ? (
            <Card>
              {quoteState === "loading" ? (
                <Body muted>Getting an authoritative token quote…</Body>
              ) : null}
              {quoteState === "error" ? (
                <Notice kind="error">
                  Token quote unavailable. Booking is blocked until you retry successfully.
                </Notice>
              ) : null}
              {quoteState === "ready" && quote ? (
                <>
                  <Text style={{ color: c.text, fontWeight: "700" }}>
                    {formatIndianNumber(quote.gross_tokens)} tokens required
                  </Text>
                  <Text style={{ color: c.muted }}>
                    Available balance: {formatIndianNumber(quote.available_balance)} TKN.
                  </Text>
                  {!quote.token_booking_available ? (
                    <Notice kind="info">
                      Token booking is disabled for this account. This priced service cannot be
                      booked until the sandbox gate and account eligibility permit it. No
                      legacy request will be sent.
                    </Notice>
                  ) : !quote.enough_tokens ? (
                    <Notice kind="error">
                      Insufficient token balance. Add no funds here; booking is blocked.
                    </Notice>
                  ) : (
                    <Notice kind="info">
                      Tokens are reserved only when the server confirms the booking.
                    </Notice>
                  )}
                </>
              ) : null}
              {quoteState === "idle" ? (
                <Body muted>Select a duration to request a token quote.</Body>
              ) : null}
            </Card>
          ) : (
            <Notice kind="info">
              This service has no token price. You can send a non-token request; no tokens are
              reserved.
            </Notice>
          )}
          {error ? <Notice kind="error">{error}</Notice> : null}
          <Button
            label={priced ? "Reserve tokens and send request" : "Send non-token request"}
            onPress={() => void request()}
            busy={busy}
            disabled={!canSubmit || !start || place.trim().length < 3 || busy}
          />
          <Body muted>
            Meet only in public places. Never share your home address. Report or block at any
            time.
          </Body>
        </>
      ) : null}
    </Screen>
  );
}
