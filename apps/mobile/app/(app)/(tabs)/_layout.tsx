import { Tabs } from "expo-router";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tabBarMetrics } from "../../../src/lib/tabBar";
import { usePalette } from "../../../src/ui";

function TabIcon({ symbol, color, focused }: { symbol: string; color: string; focused: boolean }) {
  const c = usePalette();
  return (
    <View
      style={{
        minWidth: 48,
        height: 30,
        borderRadius: 15,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: focused ? c.chipActive : "transparent",
      }}
    >
      <Text style={{ color, fontSize: 19, fontWeight: "800" }}>{symbol}</Text>
    </View>
  );
}

/** The five main tabs. Light bar, active tab highlighted in lavender. */
export default function TabsLayout() {
  const c = usePalette();
  // Edge-to-edge Android: the bar must sit above the system navigation bar (3-button or gesture), not under it.
  const bar = tabBarMetrics(useSafeAreaInsets().bottom);
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.text,
        tabBarInactiveTintColor: c.muted,
        tabBarHideOnKeyboard: true,
        tabBarStyle: {
          backgroundColor: c.tabBar,
          borderTopWidth: 1,
          borderTopColor: c.border,
          height: bar.height,
          paddingTop: bar.paddingTop,
          paddingBottom: bar.paddingBottom,
        },
        tabBarLabelStyle: { fontSize: 12, fontWeight: "700" },
      }}
    >
      {(
        [
          ["discover", "Home", "⌂"],
          ["vibes", "Vibes", "❏"],
          ["nearby", "Map", "⌖"],
          ["likes", "Likes", "♥"],
          ["chat", "Chat", "✉"],
        ] as const
      ).map(([name, title, symbol]) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title,
            tabBarAccessibilityLabel: title,
            tabBarIcon: ({ color, focused }) => (
              <TabIcon symbol={symbol} color={String(color)} focused={focused} />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
