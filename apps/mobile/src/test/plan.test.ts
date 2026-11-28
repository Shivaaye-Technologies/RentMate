import { describe, expect, it, vi } from "vitest";
vi.mock("../lib/supabase", () => ({ supabase: null }));
import { FREE_PREVIEW_LIMIT, previewFor } from "../lib/plan";

describe("free preview limits", () => {
  const ten = Array.from({ length: 10 }, (_, i) => i);
  it("shows free members the first few and counts the rest", () => {
    expect(previewFor(ten, false)).toEqual({ visible: ten.slice(0, FREE_PREVIEW_LIMIT), locked: 4 });
  });
  it("shows subscribers everyone", () => {
    expect(previewFor(ten, true)).toEqual({ visible: ten, locked: 0 });
  });
  it("locks nothing when the list is short", () => {
    expect(previewFor([1, 2], false)).toEqual({ visible: [1, 2], locked: 0 });
  });
});
