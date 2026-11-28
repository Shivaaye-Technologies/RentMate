import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { Chip, ChipRow, TopBar } from "../../../src/components/kit";
import { PeopleGrid } from "../../../src/components/PeopleGrid";
import { loadFeed } from "../../../src/lib/feed";
import { distanceText, type Person } from "../../../src/lib/people";
import { UnlockMore } from "../../../src/components/UnlockMore";
import { LAUNCH_CITIES, areaFor, locationUpdate, type LaunchCity } from "../../../src/lib/cities";
import { previewFor, useIsSubscriber } from "../../../src/lib/plan";
import { loadMyProfile } from "../../../src/lib/me";
import { supabase } from "../../../src/lib/supabase";
import { Body, Button, Notice, Screen, usePalette } from "../../../src/ui";

const RINGS = [
  { key: "2", label: "Within 2 km", max: 2 },
  { key: "5", label: "Within 5 km", max: 5 },
  { key: "10", label: "Within 10 km", max: 10 },
  { key: "all", label: "Everyone", max: Infinity },
] as const;

/**
 * Around you: people by approximate distance (the database's coarse buckets) and city. The Android app never asks
 * for location permission: you pick your area in Delhi or Bengaluru (stored as its centre, about 1 km), or hide
 * your location completely. Nobody's exact position is ever shown.
 */
export default function Nearby() {
  const c = usePalette();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [ring, setRing] = useState<(typeof RINGS)[number]["key"]>("10");
  const [error, setError] = useState<string | null>(null);
  const subscriber = useIsSubscriber();
  const [mine, setMine] = useState<{ city: string; area: string } | null | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const [pickCity, setPickCity] = useState<LaunchCity["city"]>("Delhi");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    void (async () => {
      const row = await loadMyProfile<{ lat: number | null; lng: number | null }>(supabase!).catch(
        () => null,
      );
      setMine(
        row?.lat == null ? null : (areaFor(row.lat, row.lng) ?? { city: "", area: "Approximate location" }),
      );
    })();
  }, []);

  const saveArea = async (choice: { city: LaunchCity["city"]; area: string } | null) => {
    if (!supabase || saving) return;
    setSaving(true);
    setError(null);
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) throw new Error("Sign in again to change your area.");
      const { error: e } = await supabase
        .from("profiles")
        .update(locationUpdate(choice))
        .eq("id", auth.user.id);
      if (e) throw new Error("Your area could not be saved. Try again.");
      setMine(choice);
      setPicking(false);
      setPeople(null); // distances change: reload the feed
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your area could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      if (people !== null) return;
      void loadFeed()
        .then(setPeople)
        .catch((e) => {
          setError(e instanceof Error ? e.message : "Could not load people around you.");
          setPeople([]);
        });
    }, [people]),
  );

  const max = RINGS.find((r) => r.key === ring)!.max;
  const shown = useMemo(
    () =>
      (people ?? [])
        .filter((p) => (max === Infinity ? true : p.distanceKm !== null && p.distanceKm <= max))
        .sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999)),
    [people, max],
  );
  const withDistance = (people ?? []).filter((p) => p.distanceKm !== null).length;
  const preview = previewFor(shown, subscriber);

  return (
    <Screen>
      <TopBar title="Around you" />
      <View style={{ backgroundColor: c.chipActive, borderRadius: 24, padding: 16, gap: 10 }}>
        <Text style={{ color: c.text, fontWeight: "800", fontSize: 16 }}>
          {mine ? `📍 ${mine.area}${mine.city ? `, ${mine.city}` : ""}` : "📍 Your location is hidden"}
        </Text>
        <Text style={{ color: c.text, fontSize: 13 }}>
          {mine
            ? "Others see only a rough distance, never your exact spot."
            : "Pick your area to see who's around you and appear in their Nearby. You can hide it any time."}
        </Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button
              label={mine ? "Change area" : "Show my area"}
              kind="plain"
              onPress={() => setPicking((v) => !v)}
            />
          </View>
          {mine ? (
            <View style={{ flex: 1 }}>
              <Button
                label="Hide my location"
                kind="plain"
                busy={saving}
                onPress={() => void saveArea(null)}
              />
            </View>
          ) : null}
        </View>
        {picking ? (
          <>
            <ChipRow>
              {LAUNCH_CITIES.map((x) => (
                <Chip
                  key={x.city}
                  label={x.city}
                  selected={pickCity === x.city}
                  onPress={() => setPickCity(x.city)}
                />
              ))}
            </ChipRow>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {LAUNCH_CITIES.find((x) => x.city === pickCity)!.areas.map((a) => (
                <Chip
                  key={a.name}
                  label={a.name}
                  selected={mine?.area === a.name}
                  onPress={() => void saveArea({ city: pickCity, area: a.name })}
                />
              ))}
            </View>
            <Text style={{ color: c.muted, fontSize: 12 }}>
              RentMate is live in Delhi and Bengaluru first.
            </Text>
          </>
        ) : null}
      </View>
      {people && withDistance === 0 && mine ? (
        <Body muted>Distances appear as more members near you share their area.</Body>
      ) : null}
      <ChipRow>
        {RINGS.map((r) => (
          <Chip key={r.key} label={r.label} selected={ring === r.key} onPress={() => setRing(r.key)} />
        ))}
      </ChipRow>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {people === null ? (
        <ActivityIndicator accessibilityLabel="Finding people around you" color={c.text} size="large" />
      ) : null}
      {people && !error && shown.length === 0 ? (
        <Body muted>
          {people.length === 0
            ? "Nobody is in your Discover feed right now. Try wider preferences or check back later."
            : "Nobody in this range right now. Try a wider ring."}
        </Body>
      ) : null}
      <PeopleGrid
        people={preview.visible}
        caption={(p) => distanceText(p.distanceKm) ?? p.details.city ?? undefined}
      />
      <UnlockMore locked={preview.locked} />
      <View style={{ height: 8 }} />
    </Screen>
  );
}
