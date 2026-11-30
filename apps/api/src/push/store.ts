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

export async function registerPushDevice(
  db: Pick<SupabaseClient, "rpc">,
  input: PushDeviceInput,
): Promise<void> {
  // Ownership is derived by SQL from auth.uid(); never accept a caller-supplied owner.
  const args =
    input.platform === "android"
      ? { p_platform: "android", p_token: input.token, p_subscription: null }
      : { p_platform: "web", p_token: null, p_subscription: input.subscription };
  const { error } = await db.rpc("register_push_device", args as never);
  if (error) throw new PushDeviceStoreError("Could not register this device.");
}

export class SupabasePushDeviceStore implements PushDeviceStore {
  private db: SupabaseClient;

  constructor(url: string, anonKey: string, accessToken: string) {
    this.db = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
  }

  async register(userId: string, input: PushDeviceInput) {
    // The API session is verified before this call; the database independently
    // derives the row owner from the JWT, preventing cross-account ownership claims.
    if (!userId) throw new PushDeviceStoreError("Could not register this device.");
    await registerPushDevice(this.db, input);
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
