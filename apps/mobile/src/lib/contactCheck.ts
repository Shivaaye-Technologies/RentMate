/**
 * Contact-detail checks for the profile editor, run before saving so the member sees which field to fix. The
 * database runs the same rules (private.contact_info) on every save, so this only explains, it never decides.
 */
import { contactErrorMessage, contactProblemIn } from "./shared";

/** Every string inside a prompts value (array of { question, answer } objects, or anything JSON-like). */
export function textsIn(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(textsIn);
  if (v && typeof v === "object") return Object.values(v).flatMap(textsIn);
  return [];
}

export function basicsContactProblem(b: {
  display_name?: string | null;
  bio?: string | null;
}): string | null {
  return contactProblemIn([
    { label: "Name", text: b.display_name },
    { label: "About you", text: b.bio },
  ]);
}

export function detailsContactProblem(d: {
  job?: string | null;
  neighbourhoods?: string[] | null;
  favourite_places?: string[] | null;
  prompts?: unknown;
}): string | null {
  return contactProblemIn([
    { label: "Job", text: d.job, strict: false },
    { label: "Neighbourhoods", text: (d.neighbourhoods ?? []).join(", ") },
    { label: "Favourite places", text: (d.favourite_places ?? []).join(", ") },
    { label: "Prompts", text: textsIn(d.prompts).join(" \n ") },
  ]);
}

/** A database refusal as the member should read it, or the fallback. */
export function saveErrorMessage(
  e: { code?: string; details?: string | null; message?: string },
  fallback: string,
): string {
  return contactErrorMessage(e) ?? fallback;
}
