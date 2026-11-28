import { useRouter, type Href } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { usePalette } from "../ui";

/** Shown under a free preview: how many more people a subscription unlocks, and the way to the plans. */
export function UnlockMore({ locked }: { locked: number }) {
  const c = usePalette();
  const router = useRouter();
  if (locked <= 0) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`See ${locked} more people with a subscription`}
      onPress={() => router.push("/wallet" as Href)}
      style={({ pressed }) => ({
        backgroundColor: c.chipActive,
        borderRadius: 22,
        padding: 16,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Text style={{ fontSize: 24 }}>🔒</Text>
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text, fontWeight: "800" }}>
          {locked} more {locked === 1 ? "person" : "people"} here
        </Text>
        <Text style={{ color: c.text, fontSize: 13 }}>Subscribe to see everyone</Text>
      </View>
      <Text style={{ color: c.text, fontSize: 24 }}>›</Text>
    </Pressable>
  );
}
