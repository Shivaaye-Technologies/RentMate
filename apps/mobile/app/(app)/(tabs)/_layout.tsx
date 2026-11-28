import { Tabs } from "expo-router";
import { Text, View } from "react-native";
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
          height: 72,
          paddingTop: 8,
          paddingBottom: 10,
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
