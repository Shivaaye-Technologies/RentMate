/**
 * Browser error monitoring, provider-neutral (the web half of apps/api/src/monitoring.ts, same redaction rules).
 * Off unless VITE_MONITORING_URL is an https URL: then uncaught errors and unhandled promise rejections are sent as
 * JSON to that public ingest endpoint. No credential is ever placed in the browser bundle; the endpoint must accept
 * unauthenticated browser reports (most services offer a public, write-only ingest URL for this). Its host must also
 * be added to the site's Content-Security-Policy connect-src before it is switched on (docs/ERROR_MONITORING.md).
 *
 * What leaves the browser: error name, message and a short stack, all scrubbed; the page path with ids replaced and no
 * query string or hash; the release; the session's pseudonymous user id only if the app sets it. Never form values,
 * storage, cookies, tokens, OTPs, card or bank numbers, identity documents, emails, phone numbers or addresses.
 * Reporting is rate-limited (10 events per page load) and never throws.
 */

export interface BrowserEvent {
  service: "web";
  environment: string;
  release?: string;
  level: "error";
  timestamp: string;
  error: { name: string; message: string; stack?: string };
  page?: string;
  userId?: string;
  tags: Record<string, string>;
}

export interface BrowserMonitor {
  readonly enabled: boolean;
  captureException(error: unknown, tags?: Record<string, string>): void;
  setUserId(id: string | null): void;
}

export const noopBrowserMonitor: BrowserMonitor = {
  enabled: false,
  captureException: () => undefined,
  setUserId: () => undefined,
};

function cap(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 3)}...` : s;
}

const SENSITIVE_TAG =
  /pass|secret|token|otp|code|pin|card|bank|iban|ifsc|aadha+r|pan|passport|document|proof|kyc|selfie|dob|birth|phone|mobile|contact|e.?mail|address|name|lat|lng|geo|location|session|key|razorpay|upi|vpa/i;

/** Removes secrets and personal data from free text (the same rules as apps/api/src/monitoring.ts). */
export function scrubText(text: string): string {
  return text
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

/** The page as it may be reported: path only, ids replaced, no query string or hash (which can hold tokens). */
export function safePage(pathname: string): string {
  return cap(
    scrubText(
      pathname
        .split(/[?#]/)[0]!
        .split("/")
        .map((seg) =>
          /^[0-9a-f-]{16,}$/i.test(seg) || /\d{3,}/.test(seg) || seg.includes("@") ? ":id" : seg,
        )
        .join("/"),
    ),
    200,
  );
}

export function redactBrowserEvent(e: BrowserEvent): BrowserEvent {
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(e.tags).slice(0, 20))
    tags[k] = SENSITIVE_TAG.test(k) ? "[redacted]" : cap(scrubText(v), 100);
  return {
    service: "web",
    environment: cap(e.environment, 40),
    ...(e.release ? { release: cap(e.release, 80) } : {}),
    level: "error",
    timestamp: e.timestamp,
    error: {
      name: cap(scrubText(e.error.name), 80),
      message: cap(scrubText(e.error.message), 500),
      ...(e.error.stack ? { stack: cap(scrubText(e.error.stack), 4000) } : {}),
    },
    ...(e.page ? { page: safePage(e.page) } : {}),
    ...(e.userId && /^[0-9a-f-]{36}$/i.test(e.userId) ? { userId: e.userId } : {}),
    tags,
  };
}

export interface BrowserMonitorOptions {
  url: string | undefined;
  environment?: string;
  release?: string;
  send?: (url: string, body: string) => void;
  location?: () => string;
  now?: () => Date;
  maxEvents?: number;
}

/** Sends without cookies or credentials (sendBeacon would always include the ingest host's cookies). */
function defaultSend(url: string, body: string) {
  try {
    void fetch(url, {
      method: "POST",
      body,
      keepalive: true,
      credentials: "omit",
      headers: { "content-type": "application/json" },
    }).catch(() => undefined);
  } catch {
    // Never let reporting break the page.
  }
}

export function createBrowserMonitor(o: BrowserMonitorOptions): BrowserMonitor {
  const url = o.url?.trim();
  if (!url) return noopBrowserMonitor;
  try {
    if (new URL(url).protocol !== "https:") return noopBrowserMonitor;
  } catch {
    return noopBrowserMonitor;
  }
  const send = o.send ?? defaultSend;
  const location = o.location ?? (() => (typeof window !== "undefined" ? window.location.pathname : ""));
  const now = o.now ?? (() => new Date());
  let left = o.maxEvents ?? 10;
  let userId: string | null = null;
  return {
    enabled: true,
    setUserId(id) {
      userId = id;
    },
    captureException(error, tags = {}) {
      try {
        if (left <= 0) return;
        left--;
        const err =
          error instanceof Error
            ? { name: error.name, message: error.message, ...(error.stack ? { stack: error.stack } : {}) }
            : { name: "NonError", message: typeof error === "string" ? error : "Non-error value thrown" };
        const event = redactBrowserEvent({
          service: "web",
          environment: o.environment ?? "production",
          ...(o.release ? { release: o.release } : {}),
          level: "error",
          timestamp: now().toISOString(),
          error: err,
          page: location(),
          ...(userId ? { userId } : {}),
          tags,
        });
        send(url, JSON.stringify(event));
      } catch {
        // Never let reporting break the page.
      }
    },
  };
}

/** Reports uncaught errors and unhandled rejections. Returns a function that removes the listeners. */
export function installGlobalHandlers(
  monitor: BrowserMonitor,
  target: Pick<Window, "addEventListener" | "removeEventListener"> = window,
) {
  if (!monitor.enabled) return () => undefined;
  const onError = (e: Event) =>
    monitor.captureException((e as ErrorEvent).error ?? (e as ErrorEvent).message, { kind: "error" });
  const onRejection = (e: Event) =>
    monitor.captureException((e as PromiseRejectionEvent).reason, { kind: "unhandledrejection" });
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
}

/** The app's monitor, from the build-time environment (off unless VITE_MONITORING_URL is set). */
export const browserMonitor: BrowserMonitor = createBrowserMonitor({
  url: import.meta.env.VITE_MONITORING_URL,
  environment: import.meta.env.MODE,
  ...(import.meta.env.VITE_RELEASE ? { release: import.meta.env.VITE_RELEASE } : {}),
});
