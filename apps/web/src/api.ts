import { detailsFromRow, type DetailFields } from "./details";
import { allPhotos, isNew, type LookingFor, type PersonRow, type ProfileRow } from "./profile";

export type HealthState = "checking" | "online" | "offline";

/** Base URL of the API. Set VITE_API_URL at build time; defaults to local dev. */
export function apiBaseUrl(envUrl: string | undefined = import.meta.env.VITE_API_URL): string {
  const url = (envUrl ?? "").trim() || "http://localhost:4000";
  return url.replace(/\/+$/, "");
}

export async function checkHealth(fetchFn: typeof fetch = fetch, base = apiBaseUrl()): Promise<HealthState> {
  try {
    const res = await fetchFn(`${base}/health`);
    if (!res.ok) return "offline";
    const body = (await res.json()) as { status?: string };
    return body.status === "ok" ? "online" : "offline";
  } catch {
    return "offline";
  }
}

/** A person shown in the app (from the API's ranking, or built from a profile row). */
export interface Person {
  id: string;
  score: number;
  sharedInterests: string[];
  displayName: string;
  age: number;
  bio: string;
  interests: string[];
  lookingFor: LookingFor;
  photoPath: string | null;
  verified: boolean;
  online: boolean;
  distanceKm: number | null;
  joinedAt: string | null;
  /** Optional public details (empty until filled in, or before the migration). */
  details: DetailFields;
  /** Extra photo paths after the main one. */
  photos: string[];
}

const photoList = (v: unknown, main: string | null) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== main) : [];

/** Fills in details and photos so older API responses still work. */
export function normalizePerson(raw: Partial<Person> & { details?: unknown; photos?: unknown }): Person {
  const main = raw.photoPath ?? null;
  return {
    ...(raw as Person),
    details: detailsFromRow((raw.details ?? null) as Parameters<typeof detailsFromRow>[0]),
    photos: photoList(raw.photos, main),
  };
}

/** Why Discover may be empty (from the API). */
export interface DiscoverSummary {
  /** People you have not liked, passed or blocked yet. */
  candidates: number;
  /** Of those, people outside your age range (or you are outside theirs). */
  outsideAgeRange: number;
}

export interface DiscoverResult {
  people: Person[];
  summary: DiscoverSummary | null;
}

/** A Discover failure with a message people can act on. `status` is null when the server was unreachable. */
export class DiscoverError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "DiscoverError";
  }
}

/**
 * What a 401 from the API means. The Supabase client refreshes tokens before they expire, so a 401 for a token that is
 * still valid is the server failing to confirm the sign-in (for example a misconfigured auth setting), not an expired
 * session: say so and offer "Try again" instead of a sign-out that would not help. Never refreshes or retries by
 * itself, so a server that keeps rejecting cannot cause a refresh or loading loop.
 */
export function unauthorizedError(expiresAtSec: number | null | undefined, now = Date.now()): DiscoverError {
  if (expiresAtSec && expiresAtSec * 1000 > now + 30_000) {
    return new DiscoverError(
      "RentMate's server couldn't confirm your sign-in. This isn't a problem with your account. Try again in a few minutes.",
      503,
    );
  }
  return new DiscoverError("Your session has expired. Please sign in again.", 401);
}

/**
 * The time to judge token expiry by: the API's own Date header when present and sane, so a wrong device clock (set
 * hours ahead or behind) cannot turn "server problem" into "session expired" or the reverse. Falls back to the device.
 */
export function serverNow(
  res: { headers?: { get(name: string): string | null } },
  deviceNow = Date.now(),
): number {
  const t = Date.parse(res.headers?.get("date") ?? "");
  return Number.isFinite(t) && t > Date.UTC(2020, 0, 1) ? t : deviceNow;
}

/** Ranked people to discover, from the API's matching engine. Never hides a failure. */
export async function fetchDiscover(
  token: string,
  fetchFn: typeof fetch = fetch,
  base = apiBaseUrl(),
  expiresAtSec?: number | null,
): Promise<DiscoverResult> {
  let res: Response;
  try {
    res = await fetchFn(`${base}/api/v1/matches`, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new DiscoverError(
      "Can't reach the RentMate server. Check your internet connection and try again.",
      null,
    );
  }
  const body = (await res.json().catch(() => null)) as {
    matches?: unknown;
    summary?: DiscoverSummary;
    error?: string;
  } | null;
  if (res.status === 401) throw unauthorizedError(expiresAtSec, serverNow(res));
  if (!res.ok) {
    const detail = body?.error ? `${body.error}` : "The server could not load profiles";
    throw new DiscoverError(`${detail} (error ${res.status}). Please try again.`, res.status);
  }
  if (!body || !Array.isArray(body.matches)) {
    throw new DiscoverError("The server sent an unexpected response. Please try again.", res.status);
  }
  return { people: (body.matches as Partial<Person>[]).map(normalizePerson), summary: body.summary ?? null };
}

export interface EmptyState {
  title: string;
  body: string;
  /** Offer a shortcut to the profile (age range) settings. */
  editProfile: boolean;
  /** People you passed who can be brought back (0 = don't offer). */
  reviewPasses: number;
}

/** Your own activity, used to explain an empty Discover honestly. */
export interface EmptyActivity {
  awaitingReply: number;
  passed: number;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Explains an empty Discover using the real reason and your real activity. */
export function discoverEmptyState(
  summary: DiscoverSummary | null,
  activity: EmptyActivity | null = null,
): EmptyState {
  const outside = summary?.outsideAgeRange ?? 0;
  const eligible = (summary?.candidates ?? 0) - outside;
  const waiting = activity?.awaitingReply ?? 0;
  const passed = activity?.passed ?? 0;
  const waitingLine =
    waiting > 0
      ? ` You liked ${plural(waiting, "person who hasn't", "people who haven't")} replied yet. When they like you back, you'll match and can chat.`
      : "";
  const passedLine =
    passed > 0 ? ` You passed ${plural(passed, "person", "people")}; you can bring them back.` : "";

  if (eligible > 0) {
    return {
      title: "You're all caught up",
      body: `You've seen everyone who fits your preferences for now.${waitingLine}${passedLine} New members appear here as they join.`,
      editProfile: false,
      reviewPasses: passed,
    };
  }
  if (outside > 0) {
    return {
      title: "No one in your age range yet",
      body: `${plural(outside, "person is", "people are")} outside your age range, or you're outside theirs. Widen your age range to see more people.${waitingLine}`,
      editProfile: true,
      reviewPasses: passed,
    };
  }
  if (waiting > 0 || passed > 0) {
    return {
      title: "You're all caught up",
      body: `You've seen everyone here so far.${waitingLine}${passedLine} New members appear here as they join.`,
      editProfile: false,
      reviewPasses: passed,
    };
  }
  return {
    title: "No new people yet",
    body: "RentMate is just getting started near you. New members appear here as they join, so check back soon, or invite friends to join.",
    editProfile: false,
    reviewPasses: 0,
  };
}

/** Builds a Person from a database row (used for Likes and Chats). */
export function personFromRow(row: PersonRow): Person {
  return {
    id: row.id,
    score: 0,
    sharedInterests: [],
    displayName: row.display_name,
    age: row.age,
    bio: row.bio,
    interests: row.interests ?? [],
    lookingFor: row.looking_for,
    photoPath: row.photo_path ?? null,
    verified: row.verified ?? false,
    online: row.online ?? false,
    distanceKm: row.distance_km ?? null,
    joinedAt: row.created_at ?? null,
    details: detailsFromRow(row as Parameters<typeof detailsFromRow>[0]),
    photos: photoList(row.photos, row.photo_path ?? null),
  };
}

export type Filter = "all" | "new" | "verified" | "online";

/** Discover filters: quick filter plus "I'm here for" mood. */
export function filterPeople(people: Person[], filter: Filter, mood: LookingFor | "any", now = Date.now()) {
  return people.filter((p) => {
    if (mood !== "any" && p.lookingFor !== mood) return false;
    if (filter === "new") return isNew(p.joinedAt, now);
    if (filter === "verified") return p.verified;
    if (filter === "online") return p.online;
    return true;
  });
}

/** Your own profile as others would see it (for "View profile"). */
export function personFromOwnRow(row: ProfileRow): Person {
  const photos = allPhotos(row);
  return {
    id: row.id,
    score: 0,
    sharedInterests: [],
    displayName: row.display_name,
    age: row.age,
    bio: row.bio,
    interests: row.interests ?? [],
    lookingFor: row.looking_for,
    photoPath: photos[0] ?? null,
    verified: row.verified ?? false,
    online: false,
    distanceKm: null,
    joinedAt: row.created_at ?? null,
    details: detailsFromRow(row as Parameters<typeof detailsFromRow>[0]),
    photos: photos.slice(1),
  };
}
