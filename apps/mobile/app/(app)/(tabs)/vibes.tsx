import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BackBar, TopBar } from "../../../src/components/kit";
import { PeopleGrid } from "../../../src/components/PeopleGrid";
import { loadFeed } from "../../../src/lib/feed";
import { buildVibes, vibesEmptyReason, type Vibe, type VibeTone } from "../../../src/lib/people";
import { supabase } from "../../../src/lib/supabase";
import { useSession } from "../../../src/session";
import { Body, Button, Notice, usePalette } from "../../../src/ui";
import { loadMyProfile } from "../../../src/lib/me";
import { previewFor, useIsSubscriber } from "../../../src/lib/plan";
import { UnlockMore } from "../../../src/components/UnlockMore";

const TONES: Record<VibeTone, { bg: string; card: string; title: string }> = {
  sky: { bg: "#E4EEF7", card: "#B6D6F2", title: "#3D6A92" },
  lilac: { bg: "#EFE6F3", card: "#DDBDE6", title: "#7A4E8C" },
  coral: { bg: "#F7E7E0", card: "#F4A68C", title: "#A8492C" },
  periwinkle: { bg: "#E8E9F8", card: "#B4B8EE", title: "#4F55A8" },
  sand: { bg: "#F4EEDF", card: "#EAD7AE", title: "#8A6A24" },
  mint: { bg: "#E3F2EA", card: "#B7E2C9", title: "#2F7A55" },
};

/** Vibes: themed groups of people built from real shared interests, your city and distance. */
export default function Vibes() {
  const c = usePalette();
  const subscriber = useIsSubscriber();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { session } = useSession();
  const [vibes, setVibes] = useState<Vibe[] | null>(null);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Vibe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emptyReason, setEmptyReason] = useState<ReturnType<typeof vibesEmptyReason> | null>(null);
  const cardWidth = Math.min(width - 48, 480);

  const load = useCallback(async () => {
    setError(null);
    try {
      const me = session?.user?.id;
      // Your own interests and city come from get_my_profile (city is a private column). A failure is shown as an
      // error, not as "add your hobbies".
      const [people, row] = await Promise.all([
        loadFeed(),
        me && supabase
          ? loadMyProfile<{ interests?: string[] | null; city?: string | null }>(supabase)
          : Promise.resolve(null),
      ]);
      const mine = { interests: row?.interests ?? [], city: row?.city ?? null };
      setEmptyReason(vibesEmptyReason(people.length, mine));
      setVibes(buildVibes(people, mine));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load Vibes.");
      setVibes((v) => v ?? []);
    }
  }, [session?.user?.id]);

  useFocusEffect(
    useCallback(() => {
      if (vibes === null) void load();
    }, [load, vibes]),
  );

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setOpen(null);
      return true;
    });
    return () => sub.remove();
  }, [open]);

  if (open) {
    const tone = TONES[open.tone];
    const preview = previewFor(open.people, subscriber);
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={["top", "left", "right"]}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}>
          <BackBar title={open.title} onBack={() => setOpen(null)} />
          <View style={{ backgroundColor: tone.card, borderRadius: 20, padding: 14 }}>
            <Text style={{ color: "#141210", fontWeight: "700" }}>♡ {open.why}</Text>
          </View>
          <PeopleGrid people={preview.visible} />
          <UnlockMore locked={preview.locked} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  const current = vibes?.[page];
  const tone = TONES[current?.tone ?? "lilac"];
  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: current ? tone.bg : c.bg }}
      edges={["top", "left", "right"]}
    >
      <ScrollView contentContainerStyle={{ padding: 16, gap: 22, paddingBottom: 40, flexGrow: 1 }}>
        <TopBar />
        <Text
          style={{
            color: current ? tone.title : c.text,
            fontSize: 64,
            fontWeight: "900",
            fontStyle: "italic",
            textAlign: "center",
            letterSpacing: -2,
          }}
        >
          Vibes
        </Text>
        {error ? <Notice kind="error">{error}</Notice> : null}
        {vibes === null ? (
          <ActivityIndicator accessibilityLabel="Loading Vibes" color={c.text} size="large" />
        ) : null}
        {vibes && !error && vibes.length === 0 ? (
          <View style={{ backgroundColor: c.card, borderRadius: 28, padding: 24, gap: 12 }}>
            <Text style={{ color: c.text, fontSize: 22, fontWeight: "800" }}>No Vibes yet</Text>
            <Body muted>{emptyReason?.text ?? "Nobody to show yet."}</Body>
            {emptyReason?.kind === "no-feed" ? (
              <Button label="Preferences" onPress={() => router.push("/preferences" as Href)} />
            ) : emptyReason?.kind === "no-details" ? (
              <Button label="Edit profile" onPress={() => router.push("/edit-profile" as Href)} />
            ) : null}
          </View>
        ) : null}
        {current ? (
          <>
            <View
              style={{
                alignSelf: "center",
                backgroundColor: "rgba(255,255,255,0.7)",
                borderRadius: 18,
                paddingHorizontal: 18,
                paddingVertical: 12,
              }}
            >
              <Text style={{ color: c.text, fontWeight: "600", fontSize: 16 }}>♡ {current.why}</Text>
            </View>
            <ScrollView
              horizontal
              pagingEnabled
              snapToInterval={cardWidth + 16}
              decelerationRate="fast"
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) =>
                setPage(Math.round(e.nativeEvent.contentOffset.x / (cardWidth + 16)))
              }
              contentContainerStyle={{ gap: 16, paddingHorizontal: (width - 32 - cardWidth) / 2 }}
            >
              {vibes!.map((v) => (
                <View
                  key={v.key}
                  style={{
                    width: cardWidth,
                    height: Math.round(cardWidth * 1.2),
                    borderRadius: 44,
                    backgroundColor: TONES[v.tone].card,
                    borderWidth: 3,
                    borderColor: "rgba(255,255,255,0.7)",
                    padding: 28,
                    justifyContent: "space-between",
                  }}
                >
                  <Text
                    style={{ fontSize: 72, textAlign: "center", marginTop: 20 }}
                    accessibilityElementsHidden
                  >
                    {v.art}
                  </Text>
                  <View style={{ gap: 14 }}>
                    <Text style={{ color: "#141210", fontSize: 34, fontWeight: "600", letterSpacing: -0.8 }}>
                      {v.title}
                    </Text>
                    <Text style={{ color: "#3A3530" }}>
                      {v.people.length} {v.people.length === 1 ? "person" : "people"}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`See profiles: ${v.title}`}
                      onPress={() => setOpen(v)}
                      style={{
                        alignSelf: "flex-start",
                        backgroundColor: "#141210",
                        borderRadius: 20,
                        paddingHorizontal: 22,
                        paddingVertical: 16,
                      }}
                    >
                      <Text style={{ color: "#FFFFFF", fontWeight: "800", fontSize: 16 }}>See profiles</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </ScrollView>
            <View style={{ flexDirection: "row", justifyContent: "center", gap: 8 }}>
              {vibes!.map((v, i) => (
                <View
                  key={v.key}
                  style={{
                    width: i === page ? 12 : 8,
                    height: i === page ? 12 : 8,
                    borderRadius: 6,
                    backgroundColor: i === page ? c.text : "rgba(31,27,24,0.25)",
                  }}
                />
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
