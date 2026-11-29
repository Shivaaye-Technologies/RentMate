// Onboarding save sequence against the shared profile data layer and mocked Supabase client.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  upsert: vi.fn(),
}));
vi.mock("./supabase", () => ({ supabase: { rpc: spies.rpc, from: spies.from } }));

import { birthDateError } from "./age";
import {
  ATTESTATION_FAILED,
  ATTESTATION_SIGN_IN,
  ATTESTATION_UNAVAILABLE,
  attestThenCreateProfile,
} from "./onboardingSave";

const adultBirth = "1995-06-15";
const input = {
  userId: "user-1",
  birthDate: adultBirth,
  adultConfirmed: true,
  coreRow: {
    display_name: "Asha",
    age: 30,
    looking_for: "friendship",
    age_min: 21,
    age_max: 40,
  },
  detailsRow: { city: "Pune" },
};

beforeEach(() => {
  for (const s of Object.values(spies)) s.mockReset();
  // Actual flow: read the immutable declaration, attest only if absent, then create via the narrow RPC.
  spies.rpc.mockImplementation(async (fn: string) => {
    if (fn === "my_age_attestation") return { data: [], error: null };
    if (fn === "attest_adult") return { data: 30, error: null };
    if (fn === "create_my_profile") return { data: null, error: null };
    return { data: null, error: { code: "PGRST202", message: "Unexpected RPC" } };
  });
  spies.from.mockReturnValue({ upsert: spies.upsert });
});

function expectStopped(
  result: Awaited<ReturnType<typeof attestThenCreateProfile>>,
  onCreated: unknown,
) {
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.stage).toBe("attestation");
  expect(spies.rpc).not.toHaveBeenCalledWith("create_my_profile", expect.anything());
  expect(onCreated).not.toHaveBeenCalled();
}

describe("attestThenCreateProfile", () => {
  it("checks declaration, records it when missing, then creates the profile", async () => {
    const onCreated = vi.fn();
    const result = await attestThenCreateProfile(input, onCreated);
    expect(result).toMatchObject({ ok: true, partial: false });
    expect(spies.rpc).toHaveBeenNthCalledWith(1, "my_age_attestation");
    expect(spies.rpc).toHaveBeenNthCalledWith(2, "attest_adult", {
      p_birth_date: adultBirth,
      p_confirm: true,
    });
    expect(spies.rpc).toHaveBeenNthCalledWith(3, "create_my_profile", {
      p_profile: { id: "user-1", ...input.coreRow, ...input.detailsRow },
    });
    expect(spies.rpc.mock.invocationCallOrder[0]).toBeLessThan(
      spies.rpc.mock.invocationCallOrder[1],
    );
    expect(spies.rpc.mock.invocationCallOrder[1]).toBeLessThan(
      spies.rpc.mock.invocationCallOrder[2],
    );
    expect(spies.from).not.toHaveBeenCalled();
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it("reuses an existing declaration without submitting the DOB again", async () => {
    spies.rpc.mockImplementation(async (fn: string) => {
      if (fn === "my_age_attestation") {
        return { data: [{ method: "self_declared" }], error: null };
      }
      if (fn === "create_my_profile") return { data: null, error: null };
      return { data: null, error: null };
    });
    const onCreated = vi.fn();
    const result = await attestThenCreateProfile(input, onCreated);
    expect(result).toMatchObject({ ok: true, partial: false });
    expect(spies.rpc).toHaveBeenCalledTimes(2);
    expect(spies.rpc).not.toHaveBeenCalledWith("attest_adult", expect.anything());
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it(
    "a missing declaration RPC proceeds to attestation, which fails closed if unavailable",
    async () => {
      spies.rpc.mockImplementation(async (fn: string) => {
        if (fn === "my_age_attestation") {
          return { data: null, error: { code: "PGRST202", message: "missing" } };
        }
        if (fn === "attest_adult") {
          return { data: null, error: { code: "PGRST202", message: "missing" } };
        }
        return { data: null, error: null };
      });
      const onCreated = vi.fn();
      const result = await attestThenCreateProfile(input, onCreated);
      expectStopped(result, onCreated);
      expect(result).toMatchObject({ message: ATTESTATION_UNAVAILABLE });
    },
  );

  it("a declaration lookup permission error stops onboarding", async () => {
    spies.rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "permission denied" },
    });
    const onCreated = vi.fn();
    const result = await attestThenCreateProfile(input, onCreated);
    expectStopped(result, onCreated);
    expect(result).toMatchObject({ message: expect.any(String) });
  });

  it("an authentication error during attestation stops onboarding", async () => {
    spies.rpc.mockImplementation(async (fn: string) => {
      if (fn === "my_age_attestation") return { data: [], error: null };
      return { data: null, error: { code: "PGRST301", message: "JWT expired" } };
    });
    const onCreated = vi.fn();
    const result = await attestThenCreateProfile(input, onCreated);
    expectStopped(result, onCreated);
    expect(result).toMatchObject({ message: ATTESTATION_SIGN_IN });
  });

  it("network errors stop onboarding whether returned or thrown", async () => {
    spies.rpc.mockImplementation(async (fn: string) => {
      if (fn === "my_age_attestation") return { data: [], error: null };
      return { data: null, error: { code: "", message: "TypeError: Failed to fetch" } };
    });
    const onCreated = vi.fn();
    expectStopped(await attestThenCreateProfile(input, onCreated), onCreated);
    spies.rpc.mockImplementation(async (fn: string) => {
      if (fn === "my_age_attestation") throw new TypeError("Failed to fetch");
      return { data: null, error: null };
    });
    const thrown = await attestThenCreateProfile(input, onCreated);
    expectStopped(thrown, onCreated);
    expect(thrown).toMatchObject({ message: expect.any(String) });
    expect(ATTESTATION_FAILED).toBeTruthy();
  });

  it("an unexpected declaration lookup error fails closed", async () => {
    spies.rpc.mockResolvedValue({
      data: null,
      error: { code: "XX000", message: "internal database error" },
    });
    const onCreated = vi.fn();
    const result = await attestThenCreateProfile(input, onCreated);
    expectStopped(result, onCreated);
  });

  it("a retry after a temporary attestation failure can succeed", async () => {
    spies.rpc.mockImplementation(async (fn: string) => {
      if (fn === "my_age_attestation") return { data: [], error: null };
      if (fn === "attest_adult") {
        const attempts = spies.rpc.mock.calls.filter(
          (call: unknown[]) => call[0] === "attest_adult",
        ).length;
        if (attempts === 1) {
          return { data: null, error: { code: "PGRST202", message: "missing" } };
        }
        return { data: 30, error: null };
      }
      return { data: null, error: null };
    });
    const onCreated = vi.fn();
    expectStopped(await attestThenCreateProfile(input, onCreated), onCreated);
    const retry = await attestThenCreateProfile(input, onCreated);
    expect(retry.ok).toBe(true);
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it("the 18+ confirmation remains required", async () => {
    spies.rpc.mockImplementation(async (fn: string) => {
      if (fn === "my_age_attestation") return { data: [], error: null };
      return {
        data: null,
        error: { code: "P0001", message: "Please confirm that you are 18 or older." },
      };
    });
    const onCreated = vi.fn();
    const result = await attestThenCreateProfile({ ...input, adultConfirmed: false }, onCreated);
    expect(spies.rpc).toHaveBeenCalledWith("attest_adult", {
      p_birth_date: adultBirth,
      p_confirm: false,
    });
    expectStopped(result, onCreated);
    expect(result).toMatchObject({ message: "Please confirm that you are 18 or older." });
  });

  it("an under-18 date of birth is rejected in the browser and by the server", async () => {
    const today = new Date();
    const seventeen = `${today.getFullYear() - 17}-01-01`;
    expect(birthDateError(seventeen)).toMatch(/18/);
    spies.rpc.mockImplementation(async (fn: string) => {
      if (fn === "my_age_attestation") return { data: [], error: null };
      return {
        data: null,
        error: { code: "P0001", message: "RentMate is only for people aged 18 or over." },
      };
    });
    const onCreated = vi.fn();
    const result = await attestThenCreateProfile({ ...input, birthDate: seventeen }, onCreated);
    expectStopped(result, onCreated);
    expect(result).toMatchObject({ message: "RentMate is only for people aged 18 or over." });
  });

  it("a profile creation error does not complete onboarding", async () => {
    spies.rpc.mockImplementation(async (fn: string) => {
      if (fn === "my_age_attestation") return { data: [], error: null };
      if (fn === "attest_adult") return { data: 30, error: null };
      return { data: null, error: { code: "23514", message: "check constraint" } };
    });
    const onCreated = vi.fn();
    const result = await attestThenCreateProfile(input, onCreated);
    expect(result).toMatchObject({ ok: false, stage: "profile" });
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("Onboarding delegates profile creation to this fail-closed sequence", () => {
    const src = readFileSync(new URL("./components/Onboarding.tsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/PGRST202/);
    expect(src).not.toMatch(/from\(["']profiles["']\)|\.rpc\(/);
    expect(src).toMatch(/attestThenCreateProfile\(/);
  });

  it("messages never present a self-declaration as verification", () => {
    for (const m of [ATTESTATION_FAILED, ATTESTATION_SIGN_IN, ATTESTATION_UNAVAILABLE]) {
      expect(m).not.toMatch(/verif/i);
    }
  });
});
