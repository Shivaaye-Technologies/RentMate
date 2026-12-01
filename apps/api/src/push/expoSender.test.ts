import { describe, expect, it, vi } from "vitest";
import { buildSafePushPayload, type PushEventKind } from "./payload.js";
import { getExpoPushReceipts, sendExpoPushBatch } from "./expoSender.js";

const token = "ExponentPushToken[abcdefghijklmnopqrstuv]";
const payload = buildSafePushPayload({
  id: "event-1",
  recipientId: "user-1",
  kind: "message_received",
});

function jsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(data),
  } as unknown as Response;
}

describe("Expo push sender", () => {
  it("does not send when delivery is disabled", async () => {
    const fetchImpl = vi.fn();

    const result = await sendExpoPushBatch([{ token, payload }], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({ status: "disabled", tickets: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends generic safe payloads to Expo when explicitly enabled", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        data: [{ status: "ok", id: "receipt-1" }],
      }),
    );

    const result = await sendExpoPushBatch([{ token, payload }], {
      enabled: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({
      status: "sent",
      tickets: [{ status: "ok", id: "receipt-1" }],
    });

    const [url, request] = fetchImpl.mock.calls[0] as [string, RequestInit];

    expect(url).toBe("https://exp.host/--/api/v2/push/send");

    const body = JSON.parse(String(request.body));
    expect(body[0]).toMatchObject({
      to: token,
      title: "RentMate",
      body: "You have a new message.",
      sound: "default",
      data: {
        path: "/#chats",
        category: "messages",
        tag: "rentmate:event-1",
      },
    });
    expect(JSON.stringify(body)).not.toMatch(/recipientId|private message/i);
  });

  it("keeps an optional Expo access token in the authorization header", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ data: [{ status: "ok", id: "receipt-1" }] }));

    await sendExpoPushBatch([{ token, payload }], {
      enabled: true,
      accessToken: "server-only-test-token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const request = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(request.headers).get("authorization")).toBe("Bearer server-only-test-token");
  });

  it("rejects malformed Expo tokens before making a request", async () => {
    const fetchImpl = vi.fn();

    await expect(
      sendExpoPushBatch([{ token: "not-an-expo-token", payload }], {
        enabled: true,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow("Invalid Expo push token.");

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects batches larger than 100", async () => {
    const messages = Array.from({ length: 101 }, () => ({ token, payload }));

    await expect(sendExpoPushBatch(messages, { enabled: true })).rejects.toThrow("between 1 and 100");
  });

  it("rejects mismatched ticket counts", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ data: [] }));

    await expect(
      sendExpoPushBatch([{ token, payload }], {
        enabled: true,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow("did not match");
  });

  it("does not automatically retry ambiguous HTTP failures", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({}, 503));

    await expect(
      sendExpoPushBatch([{ token, payload }], {
        enabled: true,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow("HTTP 503");

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("Expo push receipts", () => {
  it("retrieves receipts separately", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        data: {
          "receipt-1": { status: "ok" },
          "receipt-2": {
            status: "error",
            details: { error: "DeviceNotRegistered" },
          },
        },
      }),
    );

    const result = await getExpoPushReceipts(["receipt-1", "receipt-2"], {
      enabled: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result["receipt-1"]).toEqual({ status: "ok" });
    expect(result["receipt-2"]?.details?.error).toBe("DeviceNotRegistered");

    const [url, request] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://exp.host/--/api/v2/push/getReceipts");
    expect(JSON.parse(String(request.body))).toEqual({
      ids: ["receipt-1", "receipt-2"],
    });
  });

  it("does not retrieve receipts while disabled", async () => {
    const fetchImpl = vi.fn();

    const result = await getExpoPushReceipts(["receipt-1"], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({});
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("Expo sender input validation", () => {
  const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ data: [{ status: "ok", id: "receipt-1" }] }));

  it.each([
    ["body", { body: "Private message: hello" }],
    ["category", { category: "unknown" }],
    ["path", { path: "https://evil.example/" }],
    ["tag", { tag: "other:event-1" }],
  ])("rejects an unsafe payload %s", async (_field, change) => {
    const unsafePayload = { ...payload, ...change };

    await expect(
      sendExpoPushBatch([{ token, payload: unsafePayload as typeof payload }], {
        enabled: true,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow("Invalid safe push payload.");

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects successful tickets without receipt IDs", async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ data: [{ status: "ok" }] }));

    await expect(
      sendExpoPushBatch([{ token, payload }], {
        enabled: true,
        fetchImpl: fetch as unknown as typeof globalThis.fetch,
      }),
    ).rejects.toThrow("Invalid Expo ticket ID.");
  });

  it("rejects unsupported ticket statuses", async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ data: [{ status: "pending", id: "receipt-1" }] }));

    await expect(
      sendExpoPushBatch([{ token, payload }], {
        enabled: true,
        fetchImpl: fetch as unknown as typeof globalThis.fetch,
      }),
    ).rejects.toThrow("Invalid Expo ticket entry.");
  });

  it("rejects unexpected receipt IDs", async () => {
    const fetch = vi.fn().mockResolvedValue(
      jsonResponse({
        data: { "unexpected-receipt": { status: "ok" } },
      }),
    );

    await expect(
      getExpoPushReceipts(["receipt-1"], {
        enabled: true,
        fetchImpl: fetch as unknown as typeof globalThis.fetch,
      }),
    ).rejects.toThrow("Unexpected Expo receipt ID.");
  });

  it("rejects malformed receipt entries", async () => {
    const fetch = vi.fn().mockResolvedValue(
      jsonResponse({
        data: { "receipt-1": { status: "pending" } },
      }),
    );

    await expect(
      getExpoPushReceipts(["receipt-1"], {
        enabled: true,
        fetchImpl: fetch as unknown as typeof globalThis.fetch,
      }),
    ).rejects.toThrow("Invalid Expo receipt entry.");
  });

  it("rejects duplicate receipt IDs before making a request", async () => {
    const fetch = vi.fn();

    await expect(
      getExpoPushReceipts(["receipt-1", "receipt-1"], {
        enabled: true,
        fetchImpl: fetch as unknown as typeof globalThis.fetch,
      }),
    ).rejects.toThrow("Invalid Expo receipt ID batch.");

    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects receipt batches larger than 1000", async () => {
    const fetch = vi.fn();

    await expect(
      getExpoPushReceipts(
        Array.from({ length: 1001 }, (_, i) => `receipt-${i}`),
        {
          enabled: true,
          fetchImpl: fetch as unknown as typeof globalThis.fetch,
        },
      ),
    ).rejects.toThrow("Invalid Expo receipt ID batch.");

    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Expo sender payload integration", () => {
  const kinds: PushEventKind[] = [
    "like_received",
    "match_created",
    "message_received",
    "booking_requested",
    "booking_accepted",
    "booking_confirmed",
    "booking_cancelled",
    "booking_reminder",
    "call_incoming",
    "call_missed",
    "nearby_activity",
    "verification_update",
    "account_safety_update",
  ];

  it("accepts every approved payload generated by the event builder", async () => {
    const messages = kinds.map((kind, index) => ({
      token,
      payload: buildSafePushPayload({
        id: `event-${index + 1}`,
        recipientId: "user-1",
        kind,
      }),
    }));

    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        data: messages.map((_, index) => ({
          status: "ok",
          id: `receipt-${index + 1}`,
        })),
      }),
    );

    const result = await sendExpoPushBatch(messages, {
      enabled: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.status).toBe("sent");
    if (result.status === "sent") {
      expect(result.tickets).toHaveLength(kinds.length);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("Expo sender review hardening", () => {
  const accessToken = "server-only-secret-access-token";
  const fetchAs = (f: unknown) => f as typeof fetch;

  it("keeps a __proto__ receipt ID as an own key without changing the result prototype", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      // JSON.parse creates an own "__proto__" property, as a real response body would.
      json: vi.fn().mockResolvedValue(JSON.parse('{"data":{"__proto__":{"status":"ok"}}}')),
    } as unknown as Response);

    const result = await getExpoPushReceipts(["__proto__"], { enabled: true, fetchImpl: fetchAs(fetchImpl) });

    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(result, "__proto__")).toBe(true);
    expect((result as Record<string, unknown>).status).toBeUndefined();
  });

  it("treats receipts missing from the response as not yet available, never as delivered", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ data: { "receipt-1": { status: "ok" } } }));

    const result = await getExpoPushReceipts(["receipt-1", "receipt-2"], {
      enabled: true,
      fetchImpl: fetchAs(fetchImpl),
    });

    expect(result["receipt-1"]).toEqual({ status: "ok" });
    expect(Object.prototype.hasOwnProperty.call(result, "receipt-2")).toBe(false);
  });

  it("does not return the device push token that Expo echoes in ticket and receipt messages", async () => {
    const echoed = `"${token}" is not a registered push notification recipient`;
    const sendFetch = vi.fn().mockResolvedValue(
      jsonResponse({
        data: [{ status: "error", message: echoed, details: { error: "DeviceNotRegistered" } }],
      }),
    );
    const sent = await sendExpoPushBatch([{ token, payload }], {
      enabled: true,
      fetchImpl: fetchAs(sendFetch),
    });
    expect(JSON.stringify(sent)).not.toContain(token);
    expect(sent.status === "sent" && sent.tickets[0]?.details?.error).toBe("DeviceNotRegistered");

    const receiptFetch = vi.fn().mockResolvedValue(
      jsonResponse({
        data: {
          "receipt-1": { status: "error", message: echoed, details: { error: "DeviceNotRegistered" } },
        },
      }),
    );
    const receipts = await getExpoPushReceipts(["receipt-1"], {
      enabled: true,
      fetchImpl: fetchAs(receiptFetch),
    });
    expect(JSON.stringify(receipts)).not.toContain(token);
    expect(receipts["receipt-1"]?.details?.error).toBe("DeviceNotRegistered");
  });

  it("replaces network errors with a fixed message that cannot carry secrets", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new Error(`connect failed (Bearer ${accessToken}) for ${token}`));

    const failure = sendExpoPushBatch([{ token, payload }], {
      enabled: true,
      accessToken,
      fetchImpl: fetchAs(fetchImpl),
    });

    await expect(failure).rejects.toThrow("Expo request failed.");
    await failure.catch((e: Error) => {
      expect(e.message).not.toContain(accessToken);
      expect(e.message).not.toContain(token);
      expect(e).not.toHaveProperty("cause");
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("replaces malformed JSON errors with a fixed message", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockRejectedValue(new SyntaxError(`Unexpected token in "${token}"`)),
    } as unknown as Response);

    const failure = getExpoPushReceipts(["receipt-1"], { enabled: true, fetchImpl: fetchAs(fetchImpl) });

    await expect(failure).rejects.toThrow("Invalid Expo JSON response.");
    await failure.catch((e: Error) => expect(e.message).not.toContain(token));
  });

  it("aborts the request on timeout, reports it without detail, and clears its timer", async () => {
    vi.useFakeTimers();
    try {
      let seenSignal: AbortSignal | undefined;
      const fetchImpl = vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            seenSignal = init?.signal ?? undefined;
            seenSignal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          }),
      );

      const failure = sendExpoPushBatch([{ token, payload }], {
        enabled: true,
        timeoutMs: 1000,
        fetchImpl: fetchAs(fetchImpl),
      });
      const assertion = expect(failure).rejects.toThrow("Expo request timed out.");
      await vi.advanceTimersByTimeAsync(1000);
      await assertion;

      expect(seenSignal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears its timer after a successful request", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(jsonResponse({ data: [{ status: "ok", id: "receipt-1" }] }));
      await sendExpoPushBatch([{ token, payload }], { enabled: true, fetchImpl: fetchAs(fetchImpl) });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([0, 999, 30_001, 1500.5])("rejects timeout %s ms before any request", async (timeoutMs) => {
    const fetchImpl = vi.fn();
    await expect(
      sendExpoPushBatch([{ token, payload }], { enabled: true, timeoutMs, fetchImpl: fetchAs(fetchImpl) }),
    ).rejects.toThrow("Invalid Expo request timeout.");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("never places the access token in the URL or request body", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ data: [{ status: "ok", id: "receipt-1" }] }));
    await sendExpoPushBatch([{ token, payload }], {
      enabled: true,
      accessToken,
      fetchImpl: fetchAs(fetchImpl),
    });

    const [url, request] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain(accessToken);
    expect(String(request.body)).not.toContain(accessToken);
  });
});

describe("Expo 2xx responses are not success until the body is validated", () => {
  const fetchAs = (f: unknown) => f as typeof fetch;
  const send = (body: unknown, messages = [{ token, payload }]) =>
    sendExpoPushBatch(messages, {
      enabled: true,
      fetchImpl: fetchAs(vi.fn().mockResolvedValue(jsonResponse(body))),
    });

  it.each([
    ["null body", null],
    ["array body", [{ status: "ok", id: "receipt-1" }]],
    ["data as object", { data: { status: "ok", id: "receipt-1" } }],
    ["missing data", {}],
  ])("rejects an invalid send response structure: %s", async (_label, body) => {
    await expect(send(body)).rejects.toThrow("Invalid Expo ticket response.");
  });

  it("rejects malformed JSON on the send path with a fixed message", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockRejectedValue(new SyntaxError(`Unexpected token in "${token}"`)),
    } as unknown as Response);
    const failure = sendExpoPushBatch([{ token, payload }], { enabled: true, fetchImpl: fetchAs(fetchImpl) });
    await expect(failure).rejects.toThrow("Invalid Expo JSON response.");
    await failure.catch((e: Error) => expect(e.message).not.toContain(token));
  });

  it("rejects more tickets than submitted messages", async () => {
    await expect(
      send({
        data: [
          { status: "ok", id: "receipt-1" },
          { status: "ok", id: "receipt-2" },
        ],
      }),
    ).rejects.toThrow("did not match");
  });

  it("rejects a 2xx response that reports request-level errors, even alongside tickets", async () => {
    const failure = send({
      data: [{ status: "ok", id: "receipt-1" }],
      errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS", message: `bad request for ${token}` }],
    });
    await expect(failure).rejects.toThrow("Expo rejected the push request.");
    await failure.catch((e: Error) => expect(e.message).not.toContain(token));
  });

  it("accepts an empty request-level errors list", async () => {
    const result = await send({ data: [{ status: "ok", id: "receipt-1" }], errors: [] });
    expect(result.status).toBe("sent");
  });

  it("rejects duplicate ticket IDs, which would make receipts ambiguous", async () => {
    const messages = [
      { token, payload },
      { token: "ExponentPushToken[zyxwvutsrqponmlkjihgfe]", payload },
    ];
    await expect(
      send(
        {
          data: [
            { status: "ok", id: "receipt-1" },
            { status: "ok", id: "receipt-1" },
          ],
        },
        messages,
      ),
    ).rejects.toThrow("Invalid Expo ticket ID.");
  });

  it("keeps unsuccessful tickets as errors: never an ok status, never a receipt ID, never the device token", async () => {
    const other = "ExponentPushToken[zyxwvutsrqponmlkjihgfe]";
    const result = await send(
      {
        data: [
          { status: "ok", id: "receipt-1" },
          {
            status: "error",
            message: `"${other}" is not a registered push notification recipient`,
            details: { error: "DeviceNotRegistered", expoPushToken: other },
          },
        ],
      },
      [
        { token, payload },
        { token: other, payload },
      ],
    );

    expect(result.status).toBe("sent");
    if (result.status !== "sent") return;
    expect(result.tickets[0]).toEqual({ status: "ok", id: "receipt-1" });
    expect(result.tickets[1]?.status).toBe("error");
    expect(result.tickets[1]?.id).toBeUndefined();
    expect(result.tickets[1]?.details).toEqual({ error: "DeviceNotRegistered" });
    expect(JSON.stringify(result)).not.toContain(other);
  });

  it("rejects a 2xx receipt response that reports request-level errors", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ data: {}, errors: [{ code: "INTERNAL_SERVER_ERROR", message: "x" }] }),
      );
    await expect(
      getExpoPushReceipts(["receipt-1"], { enabled: true, fetchImpl: fetchAs(fetchImpl) }),
    ).rejects.toThrow("Expo rejected the receipt request.");
  });

  it.each([
    ["null body", null],
    ["data as array", { data: [] }],
  ])("rejects an invalid receipt response structure: %s", async (_label, body) => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(body));
    await expect(
      getExpoPushReceipts(["receipt-1"], { enabled: true, fetchImpl: fetchAs(fetchImpl) }),
    ).rejects.toThrow("Invalid Expo receipt response.");
  });

  it("does not echo response content in structure errors", async () => {
    const failure = send({ data: { leaked: token } });
    await expect(failure).rejects.toThrow("Invalid Expo ticket response.");
    await failure.catch((e: Error) => expect(e.message).not.toContain(token));
  });

  it("makes exactly one request and never retries on a validation failure", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ data: [] }));
    await expect(
      sendExpoPushBatch([{ token, payload }], { enabled: true, fetchImpl: fetchAs(fetchImpl) }),
    ).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
