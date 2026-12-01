import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { Chip, ChipRow, TopBar } from "../../../src/components/kit";
import { PeopleGrid } from "../../../src/components/PeopleGrid";
import { loadNearby } from "../../../src/lib/feed";
import { distanceText, type Person } from "../../../src/lib/people";
import { UnlockMore } from "../../../src/components/UnlockMore";
import { LAUNCH_CITIES, loadMyArea, locationUpdate, type LaunchCity } from "../../../src/lib/cities";
import type { NearbyResult } from "../../../src/lib/preview";
import { loadMyProfile } from "../../../src/lib/me";
import { supabase } from "../../../src/lib/supabase";
import { Body, Button, Notice, Screen, usePalette } from "../../../src/ui";

const RINGS = [
  { key: "2", label: "Within 2 km" },
  { key: "5", label: "Within 5 km" },
  { key: "10", label: "Within 10 km" },
  { key: "all", label: "Everyone" },
] as const;

/**
 * Around you: people by approximate distance (the database's coarse buckets) and city. The Android app never asks
 * for location permission: you pick your area in Delhi or Bengaluru (stored as its centre, about 1 km), or hide
 * your location completely. Nobody's exact position is ever shown.
 */
export default function Nearby() {
  const c = usePalette();
  const [result, setResult] = useState<NearbyResult | null>(null);
  const [ring, setRing] = useState<(typeof RINGS)[number]["key"]>("10");
  const [error, setError] = useState<string | null>(null);
  const [mine, setMine] = useState<{ city: string; area: string } | null | undefined>(undefined);
  const [mineError, setMineError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickCity, setPickCity] = useState<LaunchCity["city"]>("Delhi");
  const [saving, setSaving] = useState(false);

  // A failed load is an error with Retry, never "your location is hidden" (Round 5.1).
  const loadMine = useCallback(async () => {
    if (!supabase) return;
    setMineError(null);
    setMine(undefined);
    try {
      setMine(await loadMyArea(() => loadMyProfile<{ lat: number | null; lng: number | null }>(supabase!)));
    } catch (e) {
      setMineError(e instanceof Error ? e.message : "We couldn't load your area. Try again.");
    }
  }, []);
  useEffect(() => {
    void loadMine();
  }, [loadMine]);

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
      setResult(null); // distances change: reload
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your area could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  // The server applies the free limit for this ring; people beyond it are never sent to the phone.
  useFocusEffect(
    useCallback(() => {
      if (result !== null) return;
      let alive = true;
      setError(null);
      void loadNearby(ring)
        .then((r) => alive && setResult(r))
        .catch((e) => {
          if (!alive) return;
          setError(e instanceof Error ? e.message : "Could not load people around you.");
          setResult({ people: [], locked: 0, withDistance: 0, feedCount: 0 });
        });
      return () => {
        alive = false;
      };
    }, [result, ring]),
  );
  const people: Person[] | null = result?.people ?? null;

  return (
    <Screen>
      <TopBar title="Around you" />
      {mineError ? (
        <View style={{ gap: 8 }}>
          <Notice kind="error">{mineError}</Notice>
          <Button label="Try again" kind="plain" onPress={() => void loadMine()} />
        </View>
      ) : null}
      <View style={{ backgroundColor: c.chipActive, borderRadius: 24, padding: 16, gap: 10 }}>
        <Text style={{ color: c.text, fontWeight: "800", fontSize: 16 }}>
          {mine === undefined
            ? mineError
              ? "📍 Your area couldn't be loaded"
              : "📍 Loading your area…"
            : mine
              ? `📍 ${mine.area}${mine.city ? `, ${mine.city}` : ""}`
              : "📍 Your location is hidden"}
        </Text>
        <Text style={{ color: c.text, fontSize: 13 }}>
          {mine
            ? "Others see only a rough distance, never your exact spot."
            : mine === null
              ? "Pick your area to see who's around you and appear in their Nearby. You can hide it any time."
              : "Your saved area is unchanged."}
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
      {result && result.withDistance === 0 && mine ? (
        <Body muted>Distances appear as more members near you share their area.</Body>
      ) : null}
      <ChipRow>
        {RINGS.map((r) => (
          <Chip
            key={r.key}
            label={r.label}
            selected={ring === r.key}
            onPress={() => {
              if (r.key === ring) return;
              setRing(r.key);
              setResult(null);
            }}
          />
        ))}
      </ChipRow>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {people === null ? (
        <ActivityIndicator accessibilityLabel="Finding people around you" color={c.text} size="large" />
      ) : null}
      {result && !error && result.people.length === 0 ? (
        <Body muted>
          {result.feedCount === 0
            ? "Nobody is in your Discover feed right now. Try wider preferences or check back later."
            : "Nobody in this range right now. Try a wider ring."}
        </Body>
      ) : null}
      <PeopleGrid
        people={people ?? []}
        caption={(p) => distanceText(p.distanceKm) ?? p.details.city ?? undefined}
      />
      <UnlockMore locked={result?.locked ?? 0} />
      <View style={{ height: 8 }} />
    </Screen>
  );
}
