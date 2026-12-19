import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Account deletion, done on the server so that closing the browser cannot leave photos behind (P2-05). */
export interface AccountDeleter {
  /** Removes every file in the user's photo folder, then deletes the account. Safe to repeat. */
  deleteAccount(userId: string): Promise<{ photosRemoved: number }>;
}

/** "blocked": money is in flight for the account (a booking hold or an open withdrawal); nothing was deleted. */
export type AccountDeletionStage = "photos" | "account" | "blocked";

/** Why the database refuses to delete an account (public.my_account_deletion_blockers, 20261218090000). */
const BLOCKER_TEXT: Record<string, string> = {
  booking_tokens_held: "you have tokens held for a booking",
  companion_booking_open: "you have a booking that is not finished",
  withdrawal_open: "you have a withdrawal in progress",
  booking_disputed: "a booking of yours is under dispute",
  payment_in_progress: "a token purchase is still being processed",
  call_billing_pending: "a recent call has not been billed yet",
};

export function deletionBlockedMessage(blockers: string[]): string {
  const reasons = blockers.map((b) => BLOCKER_TEXT[b] ?? "money is still in progress on your account");
  return `Your account can't be deleted yet because ${[...new Set(reasons)].join(" and ")}. Finish or cancel it first, then try again.`;
}

export class AccountDeletionError extends Error {
  constructor(
    readonly stage: AccountDeletionStage,
    message: string,
  ) {
    super(message);
    this.name = "AccountDeletionError";
  }
}

const BUCKET = "photos";
const PAGE = 100;
/** Upper bound on list/remove rounds (6 photos per profile today; this allows 2,000 files). */
const MAX_ROUNDS = 20;

/**
 * Uses the member's own session (publishable key + their access token), never a privileged key: Storage's
 * "photos delete own folder" policy lets a member remove only their own files, and the database's
 * delete_my_account refuses while any file remains, so the order below is enforced on the server.
 */
export class SupabaseAccountDeleter implements AccountDeleter {
  private readonly db: SupabaseClient;

  constructor(url: string, publishableKey: string, accessToken: string, fetchFn?: typeof fetch) {
    this.db = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` }, ...(fetchFn ? { fetch: fetchFn } : {}) },
    });
  }

  private async listOwn(userId: string): Promise<string[]> {
    const { data, error } = await this.db.storage.from(BUCKET).list(userId, { limit: PAGE, offset: 0 });
    if (error) throw new AccountDeletionError("photos", "Couldn't list your photos.");
    // Folders come back with a null id; photos live directly in the user's folder.
    return (data ?? []).filter((f) => f.id !== null && f.name).map((f) => `${userId}/${f.name}`);
  }

  /** Asks the database what blocks deletion, before any photo is touched. Any failure, including "function not found"
   * (a database not yet migrated, or a stale schema cache), stops here: no photo is removed without the check. */
  private async blockers(): Promise<string[]> {
    const { data, error } = await this.db.rpc("my_account_deletion_blockers");
    if (error) throw new AccountDeletionError("account", "Couldn't check your account before deleting it.");
    return Array.isArray(data) ? data.filter((b): b is string => typeof b === "string") : [];
  }

  async deleteAccount(userId: string): Promise<{ photosRemoved: number }> {
    const blocked = await this.blockers();
    if (blocked.length > 0) throw new AccountDeletionError("blocked", deletionBlockedMessage(blocked));
    let removed = 0;
    for (let round = 0; ; round++) {
      const names = await this.listOwn(userId);
      if (names.length === 0) break;
      if (round >= MAX_ROUNDS)
        throw new AccountDeletionError("photos", "Too many photos to delete in one go.");
      const { error } = await this.db.storage.from(BUCKET).remove(names);
      if (error) throw new AccountDeletionError("photos", "Couldn't delete your photos.");
      removed += names.length;
    }
    const { error } = await this.db.rpc("delete_my_account");
    if (error) {
      // 55006: money went in flight between the check and the delete (a booking or withdrawal opened meanwhile).
      if (error.code === "55006")
        throw new AccountDeletionError("blocked", deletionBlockedMessage((error.details ?? "").split(",")));
      // P0001: a photo appeared after the folder was emptied (for example an upload from another device).
      throw new AccountDeletionError(
        "account",
        error.code === "P0001"
          ? "New photos were added while deleting. Please try again."
          : "Couldn't delete your account.",
      );
    }
    return { photosRemoved: removed };
  }
}
