import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface CreatedOrder {
  orderId: string;
  totalPaise: number;
  currency: string;
  tokens: number;
}

export interface ProviderView {
  totalPaise: number;
  currency: string;
  status: string;
  providerOrderId: string | null;
}

export interface PaymentEvent {
  eventId: string;
  type: string;
  paymentId: string | null;
  providerOrderId: string | null;
  amountPaise: number | null;
  currency: string | null;
}

/** The member's side: creates an order priced by the database (RLS and checks run as the member). */
export interface MemberPaymentStore {
  createOrder(packageCode: string, requestKey: string): Promise<CreatedOrder>;
}

/** The API's side ('payments' integration secret): provider order ids and Razorpay events. */
export interface SystemPaymentStore {
  orderForProvider(orderId: string, userId: string): Promise<ProviderView | null>;
  attachProviderOrder(orderId: string, providerOrderId: string): Promise<void>;
  recordEvent(e: PaymentEvent): Promise<string>;
}

export class PaymentStoreError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

const client = (url: string, key: string, token?: string) =>
  createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
  });

export class SupabaseMemberPaymentStore implements MemberPaymentStore {
  private db: SupabaseClient;
  constructor(url: string, publishableKey: string, accessToken: string) {
    this.db = client(url, publishableKey, accessToken);
  }
  async createOrder(packageCode: string, requestKey: string) {
    const { data, error } = await this.db.rpc("payment_create_order", {
      p_package: packageCode,
      p_idem: requestKey,
    });
    if (error) throw new PaymentStoreError(error.message, error.code);
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
    if (!row) throw new PaymentStoreError("No order was created");
    return {
      orderId: String(row.order_id),
      totalPaise: Number(row.total_paise),
      currency: String(row.currency),
      tokens: Number(row.tokens),
    };
  }
}

export class SupabaseSystemPaymentStore implements SystemPaymentStore {
  private db: SupabaseClient;
  constructor(
    url: string,
    publishableKey: string,
    private readonly secret: string,
  ) {
    this.db = client(url, publishableKey);
  }
  async orderForProvider(orderId: string, userId: string) {
    const { data, error } = await this.db.rpc("payments_order_for_provider", {
      p_secret: this.secret,
      p_order: orderId,
      p_user: userId,
    });
    if (error) throw new PaymentStoreError(error.message, error.code);
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
    return row
      ? {
          totalPaise: Number(row.total_paise),
          currency: String(row.currency),
          status: String(row.status),
          providerOrderId: typeof row.provider_order_id === "string" ? row.provider_order_id : null,
        }
      : null;
  }
  async attachProviderOrder(orderId: string, providerOrderId: string) {
    const { error } = await this.db.rpc("payments_attach_provider_order", {
      p_secret: this.secret,
      p_order: orderId,
      p_provider_order: providerOrderId,
    });
    if (error) throw new PaymentStoreError(error.message, error.code);
  }
  async recordEvent(e: PaymentEvent) {
    const { data, error } = await this.db.rpc("payments_record_event", {
      p_secret: this.secret,
      p_event: e.eventId,
      p_type: e.type,
      p_payment: e.paymentId,
      p_provider_order: e.providerOrderId,
      p_amount: e.amountPaise,
      p_currency: e.currency,
    });
    if (error) throw new PaymentStoreError(error.message, error.code);
    return String(data ?? "unknown");
  }
}
