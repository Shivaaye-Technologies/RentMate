import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { Chip, ChipRow, TopBar } from "../../../src/components/kit";
import { PeopleGrid } from "../../../src/components/PeopleGrid";
import { NearbyRadar } from "../../../src/components/NearbyRadar";
import { applyFilters, distanceRange, topInterests, type NearbyFilters } from "../../../src/lib/nearbyView";
import { loadFeed } from "../../../src/lib/feed";
import { type Person } from "../../../src/lib/people";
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
  const [view, setView] = useState<"map" | "list">("map");
  const [filters, setFilters] = useState<NearbyFilters>({
    interest: null,
    verifiedOnly: false,
    lookingFor: null,
  });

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
      if (people !== null || error) return;
      void loadFeed()
        .then(setPeople)
        .catch((e) => {
          setError(e instanceof Error ? e.message : "Could not load people around you.");
        });
    }, [people, error]),
  );

  const max = RINGS.find((r) => r.key === ring)!.max;
  const shown = useMemo(
    () =>
      applyFilters(people ?? [], filters)
        .filter((p) => (max === Infinity ? true : p.distanceKm !== null && p.distanceKm <= max))
        .sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999)),
    [people, max, filters],
  );
  const interests = useMemo(() => topInterests(people ?? []), [people]);
  const retry = () => {
    setError(null);
    setPeople(null);
  };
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
      <ChipRow>
        <Chip
          label="Verified"
          selected={filters.verifiedOnly}
          onPress={() => setFilters((f) => ({ ...f, verifiedOnly: !f.verifiedOnly }))}
        />
        {(["friendship", "relationship"] as const).map((l) => (
          <Chip
            key={l}
            label={l === "friendship" ? "Friendship" : "Relationship"}
            selected={filters.lookingFor === l}
            onPress={() => setFilters((f) => ({ ...f, lookingFor: f.lookingFor === l ? null : l }))}
          />
        ))}
        {interests.map((i) => (
          <Chip
            key={i}
            label={i}
            selected={filters.interest === i}
            onPress={() => setFilters((f) => ({ ...f, interest: f.interest === i ? null : i }))}
          />
        ))}
      </ChipRow>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {(["map", "list"] as const).map((v) => (
          <View key={v} style={{ flex: 1 }}>
            <Button
              label={v === "map" ? "Map" : "List"}
              kind={view === v ? "primary" : "plain"}
              onPress={() => setView(v)}
            />
          </View>
        ))}
      </View>
      {error ? (
        <View style={{ gap: 8 }}>
          <Notice kind="error">{error}</Notice>
          <Button label="Try again" kind="plain" onPress={retry} />
        </View>
      ) : null}
      {people === null && !error ? (
        <ActivityIndicator accessibilityLabel="Finding people around you" color={c.text} size="large" />
      ) : null}
      {people && !error && shown.length === 0 ? (
        <Body muted>
          {people.length === 0
            ? "Nobody is in your Discover feed right now. Try wider preferences or check back later."
            : "Nobody matches here right now. Try a wider ring or fewer filters."}
        </Body>
      ) : null}
      {view === "map" && shown.length ? <NearbyRadar people={preview.visible} /> : null}
      {view === "list" ? (
        <PeopleGrid
          people={preview.visible}
          caption={(p) => distanceRange(p.distanceKm) ?? p.details.city ?? undefined}
        />
      ) : null}
      <UnlockMore locked={preview.locked} />
      <View style={{ height: 8 }} />
    </Screen>
  );
}
