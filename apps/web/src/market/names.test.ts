// Regression (Round 5.3): marketplace names come from public.profile_names, never from a cross-user table read.
import { describe, expect, it, vi } from "vitest";

vi.mock("../supabase", () => ({ supabase: {} }));
const { namesWith, NAME_BATCH } = await import("./marketData");
type NameClient = Parameters<typeof namesWith>[0];

type Reply = {
  data: { id: string; display_name: string }[] | null;
  error: { code?: string; message: string } | null;
};

function fakeClient(rpcReply: (ids: string[]) => Reply) {
  const calls = { rpc: [] as { fn: string; ids: string[] }[], table: 0 };
  const rpc: NameClient["rpc"] = (fn, args) => {
    const ids = args.p_ids as string[];
    calls.rpc.push({ fn, ids });
    return Promise.resolve(rpcReply(ids));
  };
  // A trap: any attempt to read a table through this client is recorded and fails the test.
  const client = new Proxy({ rpc } as NameClient, {
    get: (target, key) => {
      if (key === "rpc") return target.rpc;
      calls.table += 1;
      throw new Error(`namesWith must not use client.${String(key)}`);
    },
  });
  return { client, calls };
}

describe("namesWith", () => {
  it("asks profile_names once for unique, non-empty ids and never reads the table", async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ id: "a", display_name: "Asha" }], error: null }));
    const names = await namesWith(client, ["a", null, "b", "a"]);
    expect(names).toEqual({ a: "Asha" });
    expect(calls.rpc).toEqual([{ fn: "profile_names", ids: ["a", "b"] }]);
    expect(calls.table).toBe(0);
  });

  it("people the database withholds are simply missing (callers show a placeholder)", async () => {
    const { client } = fakeClient(() => ({ data: [], error: null }));
    expect(await namesWith(client, ["blocked", "paused", "stranger"])).toEqual({});
  });

  it("makes no request for an empty list", async () => {
    const { client, calls } = fakeClient(() => ({ data: [], error: null }));
    expect(await namesWith(client, [null, null])).toEqual({});
    expect(calls.rpc).toEqual([]);
  });

  it("splits large lists into batches the database accepts", async () => {
    const ids = Array.from({ length: NAME_BATCH + 5 }, (_, i) => `u${i}`);
    const { client, calls } = fakeClient((batch) => ({
      data: batch.map((id) => ({ id, display_name: id.toUpperCase() })),
      error: null,
    }));
    const names = await namesWith(client, ids);
    expect(calls.rpc.map((c) => c.ids.length)).toEqual([NAME_BATCH, 5]);
    expect(Object.keys(names)).toHaveLength(NAME_BATCH + 5);
  });

  it("a database without profile_names gives no names and never falls back to reading the table", async () => {
    const { client, calls } = fakeClient(() => ({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function" },
    }));
    expect(await namesWith(client, ["a", "b"])).toEqual({});
    expect(calls.table).toBe(0);
  });

  it("any other error is reported, not hidden behind a table read", async () => {
    const { client, calls } = fakeClient(() => ({
      data: null,
      error: { code: "42501", message: "permission denied" },
    }));
    await expect(namesWith(client, ["a"])).rejects.toThrow();
    expect(calls.table).toBe(0);
  });
});
