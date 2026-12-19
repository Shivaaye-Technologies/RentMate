import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";
import { distanceRange, presenceLabel, radarPoint } from "../lib/nearbyView";
import type { Person } from "../lib/people";
import { usePalette } from "../ui";
import { Avatar } from "./kit";

/**
 * Privacy-safe map of people around you: rings by rounded distance range around "You". Positions around a ring are
 * spread by id and carry no direction. No map tiles, no coordinates, no map provider key needed.
 */
export function NearbyRadar({ people }: { people: Person[] }) {
  const c = usePalette();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const size = Math.min(width - 40, 380);
  const [selected, setSelected] = useState<Person | null>(null);
  const placed = people
    .map((p) => ({ p, pt: radarPoint(p.id, p.distanceKm, size) }))
    .filter((x): x is { p: Person; pt: { x: number; y: number } } => x.pt !== null)
    .slice(0, 40);
  const rings = [1, 2, 3, 4];
  return (
    <View style={{ gap: 10 }}>
      <View
        accessible
        accessibilityLabel={`Map of ${placed.length} people around you by rough distance`}
        style={{
          width: size,
          height: size,
          alignSelf: "center",
          borderRadius: size / 2,
          backgroundColor: c.card,
          borderWidth: 1,
          borderColor: c.border,
        }}
      >
        {rings.map((r) => {
          const d = ((r - 0.4) / rings.length) * (size - 44) + 4;
          return (
            <View
              key={r}
              pointerEvents="none"
              style={{
                position: "absolute",
                width: d,
                height: d,
                left: (size - d) / 2,
                top: (size - d) / 2,
                borderRadius: d / 2,
                borderWidth: 1,
                borderColor: c.border,
                borderStyle: "dashed",
              }}
            />
          );
        })}
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: size / 2 - 22,
            top: size / 2 - 13,
            width: 44,
            height: 26,
            borderRadius: 13,
            backgroundColor: c.accent,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: c.onAccent, fontWeight: "800", fontSize: 12 }}>You</Text>
        </View>
        {placed.map(({ p, pt }) => (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            accessibilityLabel={`${p.displayName}, ${distanceRange(p.distanceKm) ?? ""}`}
            onPress={() => setSelected(p)}
            hitSlop={6}
            style={{
              position: "absolute",
              left: pt.x - 18,
              top: pt.y - 18,
              borderRadius: 20,
              borderWidth: 2,
              borderColor: selected?.id === p.id ? c.brand : p.online ? "#22A06B" : c.card,
            }}
          >
            <Avatar path={p.photoPath} name={p.displayName} size={32} radius={16} />
          </Pressable>
        ))}
      </View>
      <Text style={{ color: c.muted, fontSize: 12, textAlign: "center" }}>
        Rings show rough distance only (under 1 km, 1–2, 2–5, 5–10 km). Direction is never shown.
      </Text>
      {selected ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${selected.displayName}'s profile`}
          onPress={() => router.push(`/user/${selected.id}` as Href)}
          style={({ pressed }) => ({
            flexDirection: "row",
            gap: 12,
            alignItems: "center",
            backgroundColor: c.card,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: c.border,
            padding: 12,
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <Avatar path={selected.photoPath} name={selected.displayName} size={56} radius={16} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.text, fontWeight: "800", fontSize: 16 }}>
              {selected.displayName}, {selected.age}
              {selected.verified ? "  ✓" : ""}
            </Text>
            <Text style={{ color: c.muted }}>
              {[distanceRange(selected.distanceKm), presenceLabel(selected)].filter(Boolean).join(" · ")}
            </Text>
            {selected.interests.length ? (
              <Text style={{ color: c.muted }} numberOfLines={1}>
                {selected.interests.slice(0, 3).join(" · ")}
              </Text>
            ) : null}
          </View>
          <Text style={{ color: c.text, fontSize: 22 }}>›</Text>
        </Pressable>
      ) : placed.length ? (
        <Text style={{ color: c.muted, textAlign: "center" }}>Tap a photo to preview.</Text>
      ) : null}
    </View>
  );
}
