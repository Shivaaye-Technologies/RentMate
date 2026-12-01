import type { PushCategory, SafePushPayload } from "./payload.js";

const EXPO_SEND_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const MAX_BATCH_SIZE = 100;
const MAX_RECEIPT_BATCH_SIZE = 1000;
const DEFAULT_TIMEOUT_MS = 10_000;

/** Exported read-only so a test can check it stays identical to the copy buildSafePushPayload produces. */
export const SAFE_COPY: Readonly<
  Record<PushCategory, { readonly bodies: readonly string[]; readonly path: string }>
> = {
  likes: { bodies: ["You have a new update."], path: "/#likes" },
  matches: { bodies: ["You have a new match."], path: "/#matches" },
  messages: { bodies: ["You have a new message."], path: "/#chats" },
  bookings: {
    bodies: [
      "You have a booking request.",
      "A booking was accepted.",
      "A booking was confirmed.",
      "A booking was updated.",
    ],
    path: "/#bookings",
  },
  booking_reminders: { bodies: ["You have an upcoming booking."], path: "/#bookings" },
  calls: {
    bodies: ["You have an incoming call.", "You missed a call."],
    path: "/#chats",
  },
  nearby: { bodies: ["There is new nearby activity."], path: "/#nearby" },
  system: {
    bodies: ["Your account status has an update.", "There is an important account update."],
    path: "/#profile",
  },
};

export interface ExpoPushMessage {
  to: string;
  title: "RentMate";
  body: string;
  sound: "default";
  priority: "high";
  channelId: "default";
  data: {
    path: string;
    category: string;
    tag: string;
  };
}

export interface ExpoTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

export interface ExpoReceipt {
  status: "ok" | "error";
  message?: string;
  details?: { error?: string };
}

export interface ExpoSenderOptions {
  enabled?: boolean;
  accessToken?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * "sent" means Expo accepted the batch and returned one validated ticket per message, in order. It is not delivery:
 * individual tickets may be errors, and an "ok" ticket only becomes delivered once its receipt says so.
 */
export type ExpoSendResult = { status: "disabled"; tickets: [] } | { status: "sent"; tickets: ExpoTicket[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Expo reports a failed request in a top-level `errors` list; an HTTP 2xx alone is not success. */
function hasRequestErrors(result: Record<string, unknown>): boolean {
  return Array.isArray(result.errors) ? result.errors.length > 0 : result.errors !== undefined;
}

function isExpoToken(token: string): boolean {
  return token.length <= 512 && /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9+/_=-]+\]$/.test(token);
}

/**
 * Expo echoes the device push token in some error messages (for example DeviceNotRegistered). Redact it before the
 * text leaves this module, and redact before truncating so a token cut at the limit cannot survive partially.
 */
function sanitizeExpoMessage(message: string): string {
  return message.replace(/(ExponentPushToken|ExpoPushToken)\[[^\]\s"']*\]?/g, "[push token]").slice(0, 1000);
}

function validateTimeout(timeoutMs: number): void {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30_000) {
    throw new Error("Invalid Expo request timeout.");
  }
}

function validateSafePayload(payload: SafePushPayload): void {
  if (!isRecord(payload) || payload.title !== "RentMate") {
    throw new Error("Invalid safe push payload.");
  }

  const category = payload.category;
  if (typeof category !== "string" || !Object.prototype.hasOwnProperty.call(SAFE_COPY, category)) {
    throw new Error("Invalid safe push payload.");
  }

  const expected = SAFE_COPY[category as PushCategory];

  if (
    typeof payload.body !== "string" ||
    !expected.bodies.includes(payload.body) ||
    payload.path !== expected.path ||
    typeof payload.tag !== "string" ||
    !/^rentmate:[A-Za-z0-9_-]{1,128}$/.test(payload.tag)
  ) {
    throw new Error("Invalid safe push payload.");
  }
}

function createMessage(token: string, payload: SafePushPayload): ExpoPushMessage {
  if (!isExpoToken(token)) {
    throw new Error("Invalid Expo push token.");
  }

  validateSafePayload(payload);

  return {
    to: token,
    title: "RentMate",
    body: payload.body,
    sound: "default",
    priority: "high",
    channelId: "default",
    data: {
      path: payload.path,
      category: payload.category,
      tag: payload.tag,
    },
  };
}

async function requestJson(url: string, body: unknown, options: ExpoSenderOptions): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  validateTimeout(timeoutMs);

  if (
    options.accessToken !== undefined &&
    (typeof options.accessToken !== "string" || options.accessToken.trim().length === 0)
  ) {
    throw new Error("Invalid Expo access token configuration.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };

    if (options.accessToken) {
      headers.Authorization = `Bearer ${options.accessToken}`;
    }

    // Errors from the network layer or the JSON parser are replaced with fixed messages and no `cause`: their text can
    // include request details or response content (tokens), and none of it is needed to decide what to do next.
    let response: Response;
    try {
      response = await (options.fetchImpl ?? fetch)(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw new Error(controller.signal.aborted ? "Expo request timed out." : "Expo request failed.");
    }

    if (!response.ok) {
      // A failed response can be ambiguous: Expo may have accepted the send.
      // Retrying belongs to a durable, idempotent delivery workflow.
      throw new Error(`Expo request failed with HTTP ${response.status}.`);
    }

    try {
      return await response.json();
    } catch {
      throw new Error(controller.signal.aborted ? "Expo request timed out." : "Invalid Expo JSON response.");
    }
  } finally {
    clearTimeout(timer);
  }
}

function parseTicket(value: unknown): ExpoTicket {
  if (!isRecord(value) || (value.status !== "ok" && value.status !== "error")) {
    throw new Error("Invalid Expo ticket entry.");
  }

  const ticket: ExpoTicket = { status: value.status };

  if (value.status === "ok") {
    if (typeof value.id !== "string" || value.id.length === 0 || value.id.length > 128) {
      throw new Error("Invalid Expo ticket ID.");
    }
    ticket.id = value.id;
  } else {
    if (value.id !== undefined && (typeof value.id !== "string" || value.id.length > 128)) {
      throw new Error("Invalid Expo ticket ID.");
    }
    if (typeof value.message === "string") {
      ticket.message = sanitizeExpoMessage(value.message);
    }
    if (isRecord(value.details) && typeof value.details.error === "string") {
      ticket.details = { error: value.details.error.slice(0, 128) };
    }
  }

  return ticket;
}

export async function sendExpoPushBatch(
  messages: Array<{ token: string; payload: SafePushPayload }>,
  options: ExpoSenderOptions = {},
): Promise<ExpoSendResult> {
  if (options.enabled !== true) {
    return { status: "disabled", tickets: [] };
  }

  if (messages.length === 0 || messages.length > MAX_BATCH_SIZE) {
    throw new Error("Expo batch must contain between 1 and 100 messages.");
  }

  const expoMessages = messages.map(({ token, payload }) => createMessage(token, payload));

  const result = await requestJson(EXPO_SEND_URL, expoMessages, options);

  if (!isRecord(result)) {
    throw new Error("Invalid Expo ticket response.");
  }

  // Fixed message: Expo's error text can describe the submitted tokens.
  if (hasRequestErrors(result)) {
    throw new Error("Expo rejected the push request.");
  }

  if (!Array.isArray(result.data)) {
    throw new Error("Invalid Expo ticket response.");
  }

  if (result.data.length !== expoMessages.length) {
    throw new Error("Expo ticket response did not match the submitted batch.");
  }

  const tickets = result.data.map(parseTicket);

  // Each receipt ID must identify exactly one message, or receipts cannot be matched back to devices.
  const ids = tickets.flatMap((ticket) => (ticket.id === undefined ? [] : [ticket.id]));
  if (new Set(ids).size !== ids.length) {
    throw new Error("Invalid Expo ticket ID.");
  }

  return { status: "sent", tickets };
}

export async function getExpoPushReceipts(
  receiptIds: string[],
  options: ExpoSenderOptions = {},
): Promise<Record<string, ExpoReceipt>> {
  if (options.enabled !== true) return {};

  if (
    receiptIds.length === 0 ||
    receiptIds.length > MAX_RECEIPT_BATCH_SIZE ||
    receiptIds.some((id) => typeof id !== "string" || id.length === 0 || id.length > 128) ||
    new Set(receiptIds).size !== receiptIds.length
  ) {
    throw new Error("Invalid Expo receipt ID batch.");
  }

  const result = await requestJson(EXPO_RECEIPTS_URL, { ids: receiptIds }, options);

  if (!isRecord(result)) {
    throw new Error("Invalid Expo receipt response.");
  }

  if (hasRequestErrors(result)) {
    throw new Error("Expo rejected the receipt request.");
  }

  if (!isRecord(result.data)) {
    throw new Error("Invalid Expo receipt response.");
  }

  const receipts: Record<string, ExpoReceipt> = {};

  for (const [id, value] of Object.entries(result.data)) {
    if (!receiptIds.includes(id)) {
      throw new Error("Unexpected Expo receipt ID.");
    }

    if (!isRecord(value) || (value.status !== "ok" && value.status !== "error")) {
      throw new Error("Invalid Expo receipt entry.");
    }

    const receipt: ExpoReceipt = { status: value.status };

    if (typeof value.message === "string") {
      receipt.message = sanitizeExpoMessage(value.message);
    }

    if (isRecord(value.details) && typeof value.details.error === "string") {
      receipt.details = { error: value.details.error.slice(0, 128) };
    }

    // Define an own property: plain assignment to "__proto__" would replace the object's prototype instead.
    Object.defineProperty(receipts, id, {
      value: receipt,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }

  return receipts;
}
