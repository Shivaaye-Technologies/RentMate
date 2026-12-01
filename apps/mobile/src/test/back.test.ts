// Regression (Round 5.1): hardware Back handlers are registered only while their screen is focused, so an inactive
// Chat tab can't close its conversation when Back is pressed on another tab.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const focus: { effect?: () => void | (() => void) } = {};
const listeners: (() => boolean)[] = [];
vi.mock("expo-router", () => ({ useFocusEffect: (fn: () => void | (() => void)) => (focus.effect = fn) }));
vi.mock("react-native", () => ({
  BackHandler: {
    addEventListener: (_: string, fn: () => boolean) => {
      listeners.push(fn);
      return { remove: () => listeners.splice(listeners.indexOf(fn), 1) };
    },
  },
}));
const { useHardwareBack } = await import("../lib/back");

describe("focus-aware hardware Back", () => {
  it("listens only between focus and blur", () => {
    const handler = vi.fn(() => true);
    useHardwareBack(handler);
    expect(listeners).toHaveLength(0); // mounted but not focused: nothing registered
    const blur = focus.effect!() as () => void;
    expect(listeners).toHaveLength(1);
    expect(listeners[0]()).toBe(true);
    blur(); // another tab is focused
    expect(listeners).toHaveLength(0);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("no screen registers a raw BackHandler listener outside the focus-aware hook", () => {
    const root = join(__dirname, "../../app");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f)) files.push(p);
      }
    };
    walk(root);
    const raw = files.filter((f) => /BackHandler\s*\.\s*addEventListener/.test(readFileSync(f, "utf8")));
    expect(raw).toEqual([]);
    for (const screen of ["(app)/(tabs)/chat.tsx", "(app)/(tabs)/vibes.tsx"])
      expect(readFileSync(join(root, screen), "utf8")).toContain("useHardwareBack(");
  });
});
