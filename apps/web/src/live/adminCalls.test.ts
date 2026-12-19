import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({
  getSession: vi.fn(async () => ({ data: { session: { access_token: "admin-token" } } })),
}));
vi.mock("../supabase", () => ({ supabase: { auth: { getSession: spies.getSession } } }));

import { AdminConsole, adminSections, LiveRemovedNotice } from "./AdminConsole";
import { adminApi } from "./adminData";

const here = dirname(fileURLToPath(import.meta.url));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("admin console after live streaming was removed (task 1b)", () => {
  it("reads the call provider's status from the calls API, with the admin's token", async () => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(JSON.stringify({ providers: [{ key: "livekit", configured: true }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    await expect(adminApi.providerStatus()).resolves.toEqual({
      providers: [{ key: "livekit", configured: true }],
    });
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/v1\/calls\/admin\/provider$/);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer admin-token");
  });

  it("surfaces a failed status check instead of claiming the provider is not configured", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "You don't have permission to do that." }), { status: 403 }),
      ),
    );
    await expect(adminApi.providerStatus()).rejects.toThrow("You don't have permission to do that.");
  });

  it("no longer offers the live-only controls or calls the removed live API", () => {
    for (const gone of ["emergencyStop", "terminate", "health"]) expect(adminApi).not.toHaveProperty(gone);
    const data = readFileSync(join(here, "adminData.ts"), "utf8");
    expect(data).not.toMatch(/api\/v1\/live|"\/admin\/(providers|health)"|\/emergency-stop|\/terminate/);
    const consoleSource = readFileSync(join(here, "AdminConsole.tsx"), "utf8");
    expect(consoleSource).not.toMatch(/StreamsDashboard|function EmergencyStop|Stop all live activity/);
  });

  it("shows Compliance and Creators, Providers only to admins, and never a Streams tab", () => {
    expect(adminSections(false).map((s) => s.key)).toEqual(["compliance", "creators"]);
    expect(adminSections(true).map((s) => s.key)).toEqual(["compliance", "creators", "providers"]);
    expect(adminSections(true).map((s) => s.label)).not.toContain("Streams");
  });

  it("explains that live streaming is removed and calls are unaffected, with no switch", () => {
    const html = renderToStaticMarkup(createElement(LiveRemovedNotice));
    expect(html).toContain("Live streaming removed");
    expect(html).toContain("Voice and video calls are not affected");
    expect(html).not.toMatch(/<button|Switch emergency stop|Stop all live activity/);
  });

  it("is titled for RentMate staff, not RentMate Live", () => {
    const html = renderToStaticMarkup(createElement(AdminConsole, { onExit: () => undefined }));
    expect(html).toContain("RentMate · Admin");
    expect(html).not.toContain("RentMate Live");
  });
});
