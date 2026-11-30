import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type PushDeviceInput =
  | { platform: "android"; token: string }
  | {
      platform: "web";
      subscription: {
        endpoint: string;
        expirationTime?: number | null;
        keys: { p256dh: string; auth: string };
      };
    };

export interface PushDeviceStore {
  register(userId: string, input: PushDeviceInput): Promise<void>;
  remove(userId: string, input: PushDeviceInput): Promise<void>;
}

export class PushDeviceStoreError extends Error {}

export class SupabasePushDeviceStore implements PushDeviceStore {
  private db: SupabaseClient;

  constructor(url: string, anonKey: string, accessToken: string) {
    this.db = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
  }

  async register(userId: string, input: PushDeviceInput) {
    const query = this.db
      .from("push_devices")
      .select("id")
      .eq("user_id", userId)
      .eq("platform", input.platform);
    const { data: rows, error: readError } =
      input.platform === "android"
        ? await query.eq("token", input.token).limit(1)
        : await query.eq("subscription->>endpoint", input.subscription.endpoint).limit(1);
    if (readError) throw new PushDeviceStoreError("Could not register this device.");
    const existing = rows?.[0] as { id: string } | undefined;
    const payload =
      input.platform === "android"
        ? {
            user_id: userId,
            platform: "android",
            token: input.token,
            subscription: null,
            enabled: true,
            last_seen_at: new Date().toISOString(),
          }
        : {
            user_id: userId,
            platform: "web",
            token: null,
            subscription: input.subscription,
            enabled: true,
            last_seen_at: new Date().toISOString(),
          };
    // The generated Supabase client schema predates this migration; the request shape
    // is validated by PushDeviceInput and the database constraints enforce its union.
    const row = payload as never;
    const result = existing
      ? await this.db.from("push_devices").update(row).eq("id", existing.id)
      : await this.db.from("push_devices").insert(row);
    if (result.error) throw new PushDeviceStoreError("Could not register this device.");
  }

  async remove(userId: string, input: PushDeviceInput) {
    let query = this.db.from("push_devices").delete().eq("user_id", userId).eq("platform", input.platform);
    query =
      input.platform === "android"
        ? query.eq("token", input.token)
        : query.eq("subscription->>endpoint", input.subscription.endpoint);
    const { error } = await query;
    if (error) throw new PushDeviceStoreError("Could not remove this device.");
  }
}
