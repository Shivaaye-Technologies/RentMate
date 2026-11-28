import { useEffect, useState } from "react";
import { supabase } from "./supabase";

/** How many people a free member sees per Nearby ring or Vibe. Subscribers see everyone. */
export const FREE_PREVIEW_LIMIT = 6;

/** Splits a list into what this member may see and how many more a subscription would unlock. */
export function previewFor<T>(items: T[], subscriber: boolean, limit = FREE_PREVIEW_LIMIT) {
  if (subscriber || items.length <= limit) return { visible: items, locked: 0 };
  return { visible: items.slice(0, limit), locked: items.length - limit };
}

/** Reads the server's verified subscription snapshot. Treated as free until it answers. */
export function useIsSubscriber(): boolean {
  const [sub, setSub] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!supabase) return;
    void supabase.rpc("my_subscription_entitlement").then(({ data }) => {
      const row = (Array.isArray(data) ? data[0] : data) as { is_subscriber?: boolean } | null;
      if (alive) setSub(row?.is_subscriber === true);
    });
    return () => {
      alive = false;
    };
  }, []);
  return sub;
}
