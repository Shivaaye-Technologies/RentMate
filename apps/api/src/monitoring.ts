/**
 * Error monitoring, provider-neutral. Code reports through `Monitor`; what receives the reports is a `MonitorTransport`.
 * This build ships one transport: a JSON POST to an ingest URL (MONITORING_INGEST_URL, with an optional bearer token
 * MONITORING_INGEST_TOKEN), which any error-monitoring service or log collector can accept. No vendor is chosen here.
 * Without MONITORING_INGEST_URL monitoring is off: every call is a no-op and nothing leaves the process.
 *
 * Every event is redacted before it is sent:
 *   - only an allowlisted shape leaves: name, message, a trimmed stack, level, tags, a few extra values, the route
 *     template and method of a request, and a pseudonymous user id. Never request bodies, query strings, headers,
 *     cookies or IP addresses;
 *   - any key that looks sensitive (passwords, secrets, tokens, OTPs and codes, keys, card, bank, identity document,
 *     selfie, date of birth, phone, email, address, payment fields) is replaced by "[redacted]" at any depth;
 *   - string values are scrubbed of configured secret values, bearer tokens, JWTs, long hex or base64 strings, email
 *     addresses, phone and card-like numbers and 4-8 digit codes;
 *   - strings are capped (message 500, stack 4,000, other values 300 characters), objects at depth 4 and 50 keys.
 * Sending never throws and never blocks a request: failures are swallowed, with a timeout per send.
 */

export type MonitorLevel = "error" | "warning" | "info";

export interface MonitorContext {
  tags?: Record<string, string | number | boolean>;
  extra?: Record<string, unknown>;
  /** Pseudonymous account id only. Never an email, phone or name. */
  userId?: string;
  request?: { method?: string; route?: string };
}

export interface MonitorEvent {
  service: string;
  environment: string;
  release?: string;
  level: MonitorLevel;
  timestamp: string;
  error?: { name: string; message: string; stack?: string };
  message?: string;
  tags: Record<string, string>;
  extra: Record<string, unknown>;
  userId?: string;
  request?: { method?: string; route?: string };
}

export interface MonitorTransport {
  send(event: MonitorEvent): Promise<void>;
}

export interface Monitor {
  readonly enabled: boolean;
  captureException(error: unknown, context?: MonitorContext): void;
  captureMessage(message: string, level?: MonitorLevel, context?: MonitorContext): void;
  /** Waits (at most timeoutMs) for reports still being sent. */
  flush(timeoutMs?: number): Promise<void>;
}

export const noopMonitor: Monitor = {
  enabled: false,
  captureException: () => undefined,
  captureMessage: () => undefined,
  flush: async () => undefined,
};

const SENSITIVE_KEY =
  /pass(word|wd|phrase)?|secret|token|otp|(^|_|-)code$|^code|pin$|cvv|cvc|card|iban|ifsc|account.?(no|num)|bank|beneficiary|aadha+r|pan|passport|licen[cs]e|document|proof|kyc|id.?number|selfie|face|liveness|dob|birth|phone|mobile|msisdn|contact|e.?mail|address|street|postcode|pincode|zip|lat|lng|lon|geo|location|name|signature|authori[sz]ation|cookie|session|api.?key|private.?key|credential|razorpay|payment.?id|vpa|upi/i;

const MAX = { message: 500, stack: 4000, value: 300, depth: 4, keys: 50 };

function cap(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 3)}...` : s;
}

/** Removes secrets and personal data from free text. */
export function scrubText(text: string, secrets: readonly string[] = []): string {
  let t = text;
  for (const s of secrets) if (s && s.length >= 8) t = t.split(s).join("[redacted]");
  return t
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/(\S)[?#][^\s"'<>)]+/g, "$1?[query]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, "Basic [redacted]")
    .replace(
      /\b(access_token|refresh_token|id_token|token|code|otp|password|passwd|secret|api_?key|key|pin|cvv|signature|authorization)((?:\\?["'])?\s*[=:]\s*)(?:\\?"[^"\\]*\\?"|\\?'[^'\\]*\\?'|[^\s&"',;]+)/gi,
      "$1$2[redacted]",
    )
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[jwt]")
    .replace(/[A-Za-z0-9._%+-]+(@|%40)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/[A-Za-z0-9._-]+@[A-Za-z]{2,}\b/g, "[upi]")
    .replace(/\b(pay|order|rfnd|refund|payout|plink|rzp_test|rzp_live|sub|cust)_[A-Za-z0-9]{6,}\b/g, "[ref]")
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[pan]")
    .replace(/\b[A-Z]{4}0[A-Z0-9]{6}\b/g, "[ifsc]")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, "[number]")
    .replace(/\+?\d[\d\s().-]{8,}\d/g, "[number]")
    .replace(/\b[A-Fa-f0-9]{24,}\b/g, "[hex]")
    .replace(/\b[A-Za-z0-9+_-]{32,}={0,2}/g, "[token]")
    .replace(/-?\d{1,3}\.\d{2,}\s*,\s*-?\d{1,3}\.\d{2,}/g, "[coords]")
    .replace(/(?<!\d)\d{4,8}(?!\d)/g, "[digits]");
}

function scrubValue(v: unknown, secrets: readonly string[], depth: number): unknown {
  if (v === null || v === undefined || typeof v === "boolean") return v;
  // Long numbers can be phone, account or ID numbers.
  if (typeof v === "number") return !Number.isFinite(v) ? String(v) : Math.abs(v) >= 100000 ? "[number]" : v;
  if (typeof v === "string") return cap(scrubText(v, secrets), MAX.value);
  if (v instanceof Error) return cap(scrubText(v.message, secrets), MAX.value);
  if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return "[binary]";
  if (depth >= MAX.depth) return "[truncated]";
  if (Array.isArray(v)) return v.slice(0, MAX.keys).map((x) => scrubValue(x, secrets, depth + 1));
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, MAX.keys)) {
      // Keys are data too: a key that is itself personal data or a secret is replaced.
      const key = scrubText(k, secrets) === k ? cap(k, 60) : "[key]";
      out[key] = SENSITIVE_KEY.test(k) ? "[redacted]" : scrubValue(x, secrets, depth + 1);
    }
    return out;
  }
  return "[unsupported]";
}

/**
 * A route template such as "/api/v1/calls/:param/join". When the caller knows the static path segments (the API's
 * documented routes), every other segment becomes ":param"; otherwise anything that is not a short lower-case word
 * (optionally ending in one digit, as in "v1") is replaced. No query string or fragment is ever kept.
 */
export function safeRoute(
  route: string | undefined,
  secrets: readonly string[] = [],
  known?: ReadonlySet<string>,
): string | undefined {
  if (!route) return undefined;
  const path = route.split("?")[0]!.split("#")[0]!;
  const templated = path
    .split("/")
    .map((seg) => {
      if (!seg || seg.startsWith(":")) return seg;
      if (known) return known.has(seg) ? seg : ":param";
      return /^[a-z][a-z-]{0,29}\d?$/.test(seg) ? seg : ":param";
    })
    .join("/");
  return cap(scrubText(templated, secrets), 200);
}

/** The event as it may leave the process. */
export function redactEvent(event: MonitorEvent, secrets: readonly string[] = []): MonitorEvent {
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(event.tags).slice(0, MAX.keys)) {
    const key = scrubText(k, secrets) === k ? cap(k, 60) : "[key]";
    tags[key] = SENSITIVE_KEY.test(k) ? "[redacted]" : cap(scrubText(String(v), secrets), 100);
  }
  return {
    service: cap(event.service, 40),
    environment: cap(event.environment, 40),
    ...(event.release ? { release: cap(event.release, 80) } : {}),
    level: event.level,
    timestamp: event.timestamp,
    ...(event.error
      ? {
          error: {
            name: cap(scrubText(event.error.name, secrets), 80),
            message: cap(scrubText(event.error.message, secrets), MAX.message),
            ...(event.error.stack ? { stack: cap(scrubText(event.error.stack, secrets), MAX.stack) } : {}),
          },
        }
      : {}),
    ...(event.message !== undefined ? { message: cap(scrubText(event.message, secrets), MAX.message) } : {}),
    tags,
    extra: scrubValue(event.extra, secrets, 0) as Record<string, unknown>,
    ...(event.userId && /^[0-9a-f-]{36}$/i.test(event.userId) ? { userId: event.userId } : {}),
    ...(event.request
      ? {
          request: {
            ...(event.request.method ? { method: cap(event.request.method.toUpperCase(), 10) } : {}),
            ...(event.request.route ? { route: safeRoute(event.request.route, secrets) } : {}),
          },
        }
      : {}),
  };
}

export interface MonitorOptions {
  transport: MonitorTransport | null;
  service: string;
  environment: string;
  release?: string;
  /** Secret values to remove from every event (the configured secrets). */
  secrets?: readonly string[];
  /** 0..1, default 1: the share of events sent. */
  sampleRate?: number;
  random?: () => number;
  now?: () => Date;
}

export function createMonitor(o: MonitorOptions): Monitor {
  if (!o.transport) return noopMonitor;
  const transport = o.transport;
  const secrets = o.secrets ?? [];
  const pending = new Set<Promise<void>>();
  const rate = Math.min(Math.max(o.sampleRate ?? 1, 0), 1);
  const now = o.now ?? (() => new Date());
  const random = o.random ?? Math.random;
  const send = (event: MonitorEvent) => {
    if (random() >= rate) return;
    let safe: MonitorEvent;
    try {
      safe = redactEvent(event, secrets);
    } catch {
      return;
    }
    const p = transport
      .send(safe)
      .catch(() => undefined)
      .finally(() => pending.delete(p));
    pending.add(p);
  };
  const base = (level: MonitorLevel, ctx: MonitorContext | undefined) => ({
    service: o.service,
    environment: o.environment,
    ...(o.release ? { release: o.release } : {}),
    level,
    timestamp: now().toISOString(),
    tags: Object.fromEntries(Object.entries(ctx?.tags ?? {}).map(([k, v]) => [k, String(v)])),
    extra: ctx?.extra ?? {},
    ...(ctx?.userId ? { userId: ctx.userId } : {}),
    ...(ctx?.request ? { request: ctx.request } : {}),
  });
  return {
    enabled: true,
    captureException(error, ctx) {
      try {
        const e =
          error instanceof Error
            ? { name: error.name, message: error.message, ...(error.stack ? { stack: error.stack } : {}) }
            : { name: "NonError", message: typeof error === "string" ? error : "Non-error value thrown" };
        send({ ...base("error", ctx), error: e });
      } catch {
        // Monitoring never breaks the caller.
      }
    },
    captureMessage(message, level = "info", ctx) {
      try {
        send({ ...base(level, ctx), message });
      } catch {
        // Monitoring never breaks the caller.
      }
    },
    async flush(timeoutMs = 2000) {
      if (pending.size === 0) return;
      await Promise.race([
        Promise.allSettled([...pending]),
        new Promise((resolve) => setTimeout(resolve, timeoutMs).unref?.()),
      ]);
    },
  };
}

/** POSTs each event as JSON to an ingest URL (https only), with an optional bearer token, a 3-second timeout. */
export class HttpJsonTransport implements MonitorTransport {
  constructor(
    private readonly url: string,
    private readonly token?: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly timeoutMs = 3000,
  ) {}
  async send(event: MonitorEvent): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      await this.fetchFn(this.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        },
        body: JSON.stringify(event),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Builds the monitor from the environment. Off (no-op) unless MONITORING_INGEST_URL is an https URL. */
export function monitoringFromEnv(
  env: NodeJS.ProcessEnv,
  service: string,
  fetchFn: typeof fetch = fetch,
  extraSecrets: readonly string[] = [],
): Monitor {
  const url = env.MONITORING_INGEST_URL?.trim();
  if (!url) return noopMonitor;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return noopMonitor;
  }
  if (parsed.protocol !== "https:") return noopMonitor;
  const token = env.MONITORING_INGEST_TOKEN?.trim() || undefined;
  const rate = Number(env.MONITORING_SAMPLE_RATE ?? "1");
  const secretValues = Object.entries(env)
    .filter(
      ([k, v]) =>
        /SECRET|TOKEN|KEY|PASS|DSN|CREDENTIAL|PRIVATE|ACCOUNT_JSON|DATABASE_URL/i.test(k) &&
        typeof v === "string" &&
        v.length >= 8,
    )
    .map(([, v]) => v as string);
  return createMonitor({
    transport: new HttpJsonTransport(parsed.toString(), token, fetchFn),
    service,
    environment: env.MONITORING_ENVIRONMENT?.trim() || env.NODE_ENV || "production",
    ...(env.RENDER_GIT_COMMIT ? { release: env.RENDER_GIT_COMMIT.slice(0, 12) } : {}),
    secrets: [...secretValues, ...extraSecrets, ...(token ? [token] : [])],
    sampleRate: Number.isFinite(rate) ? rate : 1,
  });
}
