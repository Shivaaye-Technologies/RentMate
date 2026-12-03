import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BOOKING_COLUMNS,
  BOOKING_RPC,
  BOOKING_SELECT,
  canConfirmMeetup,
  meetingDirectionsUrl,
  meetingPlaceView,
  placeAnswerOptions,
} from "./bookingContract";

const root = join(__dirname, "..", "..", "..", "..");
const migrations = readdirSync(join(root, "supabase", "migrations"))
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(join(root, "supabase", "migrations", f), "utf8"))
  .join("\n");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("shared booking contract matches the database", () => {
  it("every RPC both clients call exists as a public function", () => {
    for (const fn of Object.values(BOOKING_RPC))
      expect(migrations, fn).toMatch(new RegExp(`function public\\.${fn}\\s*\\(`));
  });

  it("every selected booking column exists on public.bookings", () => {
    for (const col of BOOKING_COLUMNS)
      expect(migrations, col).toMatch(
        new RegExp(
          `(create table public\\.bookings[\\s\\S]*?\\b${col}\\b)|(alter table public\\.bookings[^;]*\\b${col}\\b)`,
        ),
      );
    expect(BOOKING_SELECT.split(", ")).toEqual([...BOOKING_COLUMNS]);
  });
});

describe("web and Android use the same contract", () => {
  const mobile = [
    "apps/mobile/app/(app)/booking/[id].tsx",
    "apps/mobile/app/(app)/booking/index.tsx",
    "apps/mobile/app/(app)/booking/new/[companion].tsx",
  ].map(read);
  const web = read("apps/web/src/market/marketData.ts");

  it("both read bookings with BOOKING_SELECT, not a private column list", () => {
    expect(web).toContain(".select(BOOKING_SELECT)");
    expect(mobile[0]).toContain(".select(BOOKING_SELECT)");
    expect(mobile[1]).toContain(".select(BOOKING_SELECT)");
  });

  it("no source file in either app hard-codes a booking RPC name", () => {
    const files = (dir: string): string[] =>
      readdirSync(join(root, dir), { withFileTypes: true }).flatMap((d) =>
        d.isDirectory()
          ? d.name === "node_modules"
            ? []
            : files(join(dir, d.name))
          : /\.(ts|tsx)$/.test(d.name) && !/\.test\.tsx?$/.test(d.name)
            ? [join(dir, d.name)]
            : [],
      );
    const all = [...files("apps/web/src"), ...files("apps/mobile/app"), ...files("apps/mobile/src")];
    expect(all.length).toBeGreaterThan(50);
    for (const f of all)
      for (const fn of Object.values(BOOKING_RPC)) expect(read(f), f).not.toContain(`rpc("${fn}"`);
  });

  it("both apps expire stale requests on the server before listing, with the same list size", () => {
    expect(web).toContain("rpc(BOOKING_RPC.expireStale)");
    expect(mobile[1]).toContain("rpc(BOOKING_RPC.expireStale)");
    expect(web).toContain(".limit(BOOKING_LIST_LIMIT)");
    expect(mobile[1]).toContain(".limit(BOOKING_LIST_LIMIT)");
  });

  it("Android re-exports the shared contract and companion converters", () => {
    const shared = read("apps/mobile/src/lib/shared.ts");
    for (const name of ["BOOKING_RPC", "BOOKING_SELECT", "canConfirmMeetup", "companionRow", "serviceRow"])
      expect(shared).toContain(name);
    const editor = read("apps/mobile/app/(app)/companion-profile.tsx");
    expect(editor).toContain("companionRow(");
    expect(editor).toContain("serviceRow(");
    expect(read("apps/web/src/market/CompanionDashboard.tsx")).toContain("companionRow(");
  });

  it("both clients chat on the same booking_messages table", () => {
    expect(read("apps/mobile/app/(app)/booking/chat/[id].tsx")).toContain('from("booking_messages")');
    expect(read("apps/web/src/market/BookingChat.tsx")).toContain('from("booking_messages")');
  });
});

describe("booking helpers", () => {
  const base = {
    member_id: "m",
    companion_id: "c",
    status: "accepted",
    starts_at: "2026-12-03T10:00:00Z",
  } as const;
  it("only the member confirms the meetup, and only once it has started", () => {
    const before = Date.parse("2026-12-03T09:59:00Z");
    const after = Date.parse("2026-12-03T10:01:00Z");
    expect(canConfirmMeetup(base, "m", after)).toBe(true);
    expect(canConfirmMeetup(base, "m", before)).toBe(false);
    expect(canConfirmMeetup(base, "c", after)).toBe(false);
    expect(canConfirmMeetup({ ...base, status: "requested" }, "m", after)).toBe(false);
  });
  it("shows the confirmed place, falls back to the meeting point, and links Google Maps directions", () => {
    expect(meetingPlaceView({ meeting_point: "Cafe X" } as never).name).toBe("Cafe X");
    const url = new URL(
      meetingDirectionsUrl({
        meeting_point: "x",
        meeting_place_name: "Blue Tokai",
        meeting_place_address: "Hauz Khas",
        meeting_place_id: "ChIJabc",
      } as never),
    );
    expect(url.hostname).toBe("www.google.com");
    expect(url.searchParams.get("destination_place_id")).toBe("ChIJabc");
  });
  it("the proposer may withdraw; the other side accepts or rejects", () => {
    expect(placeAnswerOptions("m", "m")).toEqual(["withdraw"]);
    expect(placeAnswerOptions("m", "c")).toEqual(["accept", "reject"]);
  });
});
