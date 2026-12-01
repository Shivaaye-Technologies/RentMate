import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Text, View, useWindowDimensions } from "react-native";
import { ActionBar, ActivePill, FactRow, Panel, PhotoCard, TopBar } from "../../../src/components/kit";
import { UnlockMore } from "../../../src/components/UnlockMore";
import { loadFeedPage, react, takeFeedStale } from "../../../src/lib/feed";
import { activityText, distanceText, type Person } from "../../../src/lib/people";
import { signedPhotoUrl } from "../../../src/lib/photos";
import { supabase } from "../../../src/lib/supabase";
import { Body, Button, Notice, Screen, usePalette } from "../../../src/ui";

/** Home: one person at a time, photo first, with pass / like / book (verified companions only). */
export default function Discover() {
  const c = usePalette();
  const router = useRouter();
  const { height } = useWindowDimensions();
  const photoHeight = Math.round(Math.min(620, Math.max(360, height * 0.62)));
  const [people, setPeople] = useState<Person[] | null>(null);
  const [locked, setLocked] = useState(0);
  // The last load failed: never show that as "you've seen everyone" or as a stale locked count.
  const [failed, setFailed] = useState(false);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const page = await loadFeedPage();
      setPeople(page.people);
      setLocked(page.locked);
      setFailed(false);
      setIndex(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load profiles.");
      setFailed(true);
      setLocked(0);
      setPeople((p) => p ?? []);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (people === null || takeFeedStale()) void load();
    }, [load, people]),
  );

  const person = people?.[index] ?? null;

  useEffect(() => {
    let active = true;
    setPhoto(null);
    if (person?.photoPath) void signedPhotoUrl(person.photoPath).then((u) => active && setPhoto(u));
    return () => {
      active = false;
    };
  }, [person?.photoPath]);

  // The blue star books a meetup. Only approved companions are visible in companion_profiles (RLS).
  const [isCompanion, setIsCompanion] = useState(false);
  useEffect(() => {
    let alive = true;
    setIsCompanion(false);
    if (!person || !supabase) return;
    void supabase
      .from("companion_profiles")
      .select("user_id")
      .eq("user_id", person.id)
      .maybeSingle()
      .then(({ data }) => alive && setIsCompanion(!!data));
    return () => {
      alive = false;
    };
  }, [person]);

  const book = () => {
    if (!person) return;
    setError(null);
    if (!isCompanion) {
      setNote(
        `${person.displayName} isn't taking bookings. Only ID-verified companions can be booked. Send a like to start chatting.`,
      );
      return;
    }
    setNote(null);
    router.push({ pathname: "/booking/new/[companion]", params: { companion: person.id } } as never);
  };

  const act = async (kind: "like" | "pass") => {
    if (!person || busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await react(person, kind);
      setNote(null);
      setIndex((i) => i + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That action could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <TopBar filters />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {note ? <Notice kind="info">{note}</Notice> : null}
      {people === null ? (
        <View style={{ height: photoHeight, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator accessibilityLabel="Finding people" color={c.text} size="large" />
        </View>
      ) : null}
      {people !== null && !person && failed ? (
        <Panel style={{ alignItems: "center", paddingVertical: 36 }}>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: "800", textAlign: "center" }}>
            Couldn't load people
          </Text>
          <Body muted>Check your connection and try again.</Body>
          <Button label="Try again" onPress={() => void load()} />
        </Panel>
      ) : null}
      {people !== null && !person && !failed ? (
        <Panel style={{ alignItems: "center", paddingVertical: 36 }}>
          <Text style={{ fontSize: 44 }}>🌙</Text>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: "800", textAlign: "center" }}>
            {locked > 0 ? "That's your free picks for now" : "You've seen everyone for now"}
          </Text>
          <Body muted>
            {locked > 0
              ? "Refresh for the next people, or subscribe to see everyone at once."
              : "New people join every day. Widen your preferences or check back later."}
          </Body>
          <UnlockMore locked={locked} />
          <Button label="Refresh" onPress={() => void load()} />
          <Button label="Preferences" kind="plain" onPress={() => router.push("/preferences" as Href)} />
        </Panel>
      ) : null}
      {person ? (
        <>
          <PhotoCard
            uri={photo}
            height={photoHeight}
            initials={person.displayName.slice(0, 1).toUpperCase()}
            accessibilityLabel={`Open ${person.displayName}'s profile`}
            onPress={() => router.push({ pathname: "/user/[id]", params: { id: person.id } } as never)}
          >
            {activityText(person) ? <ActivePill label={activityText(person)!} /> : null}
            <Text style={{ color: "#FFFFFF", fontSize: 38, fontWeight: "700", letterSpacing: -0.8 }}>
              {person.displayName}, {person.age}
              {person.verified ? "  ✓" : ""}
            </Text>
            {person.details.city ? (
              <Text style={{ color: "#FFFFFF", fontSize: 18, fontWeight: "700" }}>
                🏠 {person.details.city}
              </Text>
            ) : null}
          </PhotoCard>
          <ActionBar
            busy={busy}
            onPass={() => void act("pass")}
            onLike={() => void act("like")}
            onBook={book}
          />
          {person.details.job || distanceText(person.distanceKm) ? (
            <Panel style={{ paddingVertical: 8 }}>
              {person.details.job ? (
                <FactRow glyph="💼" text={person.details.job} last={!distanceText(person.distanceKm)} />
              ) : null}
              {distanceText(person.distanceKm) ? (
                <FactRow glyph="📍" text={distanceText(person.distanceKm)!} last />
              ) : null}
            </Panel>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
