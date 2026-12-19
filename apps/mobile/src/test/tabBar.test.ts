import { describe, expect, it } from "vitest";
import { tabBarMetrics } from "../lib/tabBar";

describe("tab bar clears the Android navigation bar", () => {
  it("adds the system bottom inset (3-button bar ≈ 48 dp, gesture bar ≈ 16–24 dp)", () => {
    expect(tabBarMetrics(48)).toEqual({ height: 116, paddingTop: 8, paddingBottom: 54 });
    expect(tabBarMetrics(24).paddingBottom).toBe(30);
  });
  it("keeps a minimum padding with no inset and ignores bad values", () => {
    expect(tabBarMetrics(0)).toEqual({ height: 70, paddingTop: 8, paddingBottom: 8 });
    expect(tabBarMetrics(Number.NaN).paddingBottom).toBe(8);
    expect(tabBarMetrics(-5).paddingBottom).toBe(8);
  });
});
